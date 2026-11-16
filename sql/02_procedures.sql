-- LOCAL DEV ONLY. Every stored procedure the backend calls (npm run check:db verifies names + params),
-- plus the views / helpers they share. sp_BookAppointmentFromLandingPage is the DB team's own procedure, unchanged.
-- Conventions the backend (src/utils/sp.js) relies on:
--   * failure  -> a row  SELECT <status >= 400> AS StatusCode, '<msg>' AS Message
--   * denied   -> RAISERROR('Only ...', 16, 1)   (error 50000; "Only ..." becomes HTTP 403)
-- Safe to re-run (CREATE OR ALTER).
USE HIMS_DEV;
GO

-- ====================================================================
-- HELPERS
-- ====================================================================
CREATE OR ALTER FUNCTION dbo.fn_UserHasRole (@UserId INT, @RoleName NVARCHAR(50))
RETURNS BIT
AS
BEGIN
    RETURN CAST(CASE WHEN EXISTS (
        SELECT 1
        FROM dbo.user_roles ur
        JOIN dbo.roles r ON r.id = ur.role_id
        WHERE ur.user_id = @UserId AND ur.is_active = 1
          AND r.is_active = 1 AND r.role_name = @RoleName
    ) THEN 1 ELSE 0 END AS BIT);
END
GO

-- Monday = 1 ... Sunday = 7, for ORDER BY.
CREATE OR ALTER FUNCTION dbo.fn_DayOrder (@Day NVARCHAR(10))
RETURNS INT
AS
BEGIN
    RETURN CHARINDEX(LEFT(@Day, 3) + N',', N'Mon,Tue,Wed,Thu,Fri,Sat,Sun,') / 4 + 1;
END
GO

CREATE OR ALTER VIEW dbo.vw_Doctors
AS
SELECT d.id AS DoctorId, d.user_id AS UserId, u.username AS Username,
       d.first_name AS FirstName, d.last_name AS LastName,
       TRIM(CONCAT(d.first_name, N' ', d.last_name)) AS DoctorName,
       d.gender AS Gender, d.phone AS Phone, d.email AS Email,
       d.qualification_degree AS QualificationDegree, d.department_name AS Specialization,
       d.years_of_experience AS YearsOfExperience, d.consultation_fee AS ConsultationFee,
       d.available_days AS AvailableDays, d.shift_time AS ShiftTime, d.opd_cabin AS OpdCabin,
       d.duty_status AS DutyStatus, d.registration_number AS RegistrationNumber,
       d.is_active AS IsActive, d.created_at AS CreatedAt
FROM dbo.Doctors d
LEFT JOIN dbo.users u ON u.id = d.user_id;
GO

CREATE OR ALTER VIEW dbo.vw_Patients
AS
SELECT p.id AS PatientId, p.user_id AS UserId, u.username AS Username, p.patient_mrn AS PatientMRN,
       p.first_name AS FirstName, p.last_name AS LastName,
       TRIM(CONCAT(p.first_name, N' ', p.last_name)) AS FullName,
       p.date_of_birth AS DateOfBirth, p.gender AS Gender, p.phone AS Phone, p.email AS Email,
       p.address AS Address, p.blood_group AS BloodGroup, p.height AS Height, p.weight AS Weight,
       p.allergies AS Allergies, p.relative_name AS RelativeName,
       p.relative_relationship AS RelativeRelationship, p.relative_phone AS RelativePhone,
       CAST(CASE WHEN p.user_id IS NULL THEN 1 ELSE 0 END AS BIT) AS IsGuest,
       p.is_active AS IsActive, p.created_at AS CreatedAt
FROM dbo.Patients p
LEFT JOIN dbo.users u ON u.id = p.user_id;
GO

CREATE OR ALTER VIEW dbo.vw_Pharmacists
AS
SELECT ph.id AS PharmacistId, ph.user_id AS UserId, u.username AS Username, u.email AS Email,
       ph.first_name AS FirstName, ph.last_name AS LastName, ph.phone AS Phone,
       ph.shift_start_time AS ShiftStartTime, ph.shift_end_time AS ShiftEndTime,
       u.is_active AS IsActive, ph.created_at AS CreatedAt
FROM dbo.Pharmacists ph
JOIN dbo.users u ON u.id = ph.user_id;
GO

CREATE OR ALTER VIEW dbo.vw_Appointments
AS
SELECT a.id AS AppointmentId,
       a.patient_id AS PatientId, p.user_id AS PatientUserId, p.patient_mrn AS PatientMRN,
       TRIM(CONCAT(p.first_name, N' ', p.last_name)) AS PatientName, p.phone AS PatientPhone,
       a.doctor_id AS DoctorId, TRIM(CONCAT(d.first_name, N' ', d.last_name)) AS DoctorName,
       d.department_name AS Specialization,
       a.appointment_datetime AS AppointmentDateTime, a.reason AS Reason, a.status AS Status,
       a.created_at AS CreatedAt, a.updated_at AS UpdatedAt
FROM dbo.Appointments a
JOIN dbo.Patients p ON p.id = a.patient_id
JOIN dbo.Doctors d ON d.id = a.doctor_id;
GO

-- ====================================================================
-- ACCOUNTS (sp_Create*Account / sp_Get*ForLogin)
-- ====================================================================
-- Shared body for the four sp_Create*Account procedures.
CREATE OR ALTER PROCEDURE dbo.sp_Internal_CreateAccount
    @RoleName NVARCHAR(50), @Username NVARCHAR(50), @Email NVARCHAR(150),
    @PasswordHash NVARCHAR(255), @CreatedByUserId INT = NULL, @NewUserId INT = NULL OUTPUT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @NewUserId = NULL;

    IF EXISTS (SELECT 1 FROM dbo.users WHERE username = @Username OR email = @Email)
    BEGIN SELECT 409 AS StatusCode, N'Username or email already exists.' AS Message; RETURN; END

    BEGIN TRAN;
        INSERT INTO dbo.users (username, email, password_hash, created_by)
        VALUES (@Username, LOWER(@Email), @PasswordHash, @CreatedByUserId);
        SET @NewUserId = SCOPE_IDENTITY();
        INSERT INTO dbo.user_roles (user_id, role_id)
        SELECT @NewUserId, id FROM dbo.roles WHERE role_name = @RoleName;
    COMMIT;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_CreatePatientAccount
    @Username NVARCHAR(50), @Email NVARCHAR(150), @PasswordHash NVARCHAR(255)
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @UserId INT;
    EXEC dbo.sp_Internal_CreateAccount N'Patient', @Username, @Email, @PasswordHash, NULL, @UserId OUTPUT;
    IF @UserId IS NOT NULL
        SELECT 201 AS StatusCode, @UserId AS UserId, N'Patient account created.' AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_CreateDoctorAccount
    @Username NVARCHAR(50), @Email NVARCHAR(150), @PasswordHash NVARCHAR(255), @CreatedByUserId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF @CreatedByUserId IS NULL OR dbo.fn_UserHasRole(@CreatedByUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can create doctor accounts.', 16, 1); RETURN; END
    DECLARE @UserId INT;
    EXEC dbo.sp_Internal_CreateAccount N'Doctor', @Username, @Email, @PasswordHash, @CreatedByUserId, @UserId OUTPUT;
    IF @UserId IS NOT NULL
        SELECT 201 AS StatusCode, @UserId AS UserId, N'Doctor account created.' AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_CreatePharmacistAccount
    @Username NVARCHAR(50), @Email NVARCHAR(150), @PasswordHash NVARCHAR(255), @CreatedByUserId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF @CreatedByUserId IS NULL OR dbo.fn_UserHasRole(@CreatedByUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can create pharmacist accounts.', 16, 1); RETURN; END
    DECLARE @UserId INT;
    EXEC dbo.sp_Internal_CreateAccount N'Pharmacist', @Username, @Email, @PasswordHash, @CreatedByUserId, @UserId OUTPUT;
    IF @UserId IS NOT NULL
        SELECT 201 AS StatusCode, @UserId AS UserId, N'Pharmacist account created.' AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_CreateAdminAccount
    @Username NVARCHAR(50), @Email NVARCHAR(150), @PasswordHash NVARCHAR(255), @CreatedByUserId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF @CreatedByUserId IS NULL OR dbo.fn_UserHasRole(@CreatedByUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can create admin accounts.', 16, 1); RETURN; END
    DECLARE @UserId INT;
    EXEC dbo.sp_Internal_CreateAccount N'Admin', @Username, @Email, @PasswordHash, @CreatedByUserId, @UserId OUTPUT;
    IF @UserId IS NOT NULL
        SELECT 201 AS StatusCode, @UserId AS UserId, N'Admin account created.' AS Message;
END
GO

-- Shared body for the sp_Get*ForLogin procedures. No row = unknown user (the API answers 401).
CREATE OR ALTER PROCEDURE dbo.sp_Internal_GetForLogin
    @RoleName NVARCHAR(50), @UsernameOrEmail NVARCHAR(150)
AS
BEGIN
    SET NOCOUNT ON;
    SELECT u.id AS UserId, u.username AS Username, u.email AS Email,
           u.password_hash AS PasswordHash, u.is_active AS IsActive, u.is_locked AS IsLocked,
           r.role_name AS RoleName
    FROM dbo.users u
    JOIN dbo.user_roles ur ON ur.user_id = u.id AND ur.is_active = 1
    JOIN dbo.roles r ON r.id = ur.role_id AND r.is_active = 1
    WHERE r.role_name = @RoleName
      AND (u.username = @UsernameOrEmail OR u.email = LOWER(@UsernameOrEmail));
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_GetPatientForLogin @UsernameOrEmail NVARCHAR(150)
AS EXEC dbo.sp_Internal_GetForLogin N'Patient', @UsernameOrEmail;
GO
CREATE OR ALTER PROCEDURE dbo.sp_GetDoctorForLogin @UsernameOrEmail NVARCHAR(150)
AS EXEC dbo.sp_Internal_GetForLogin N'Doctor', @UsernameOrEmail;
GO
CREATE OR ALTER PROCEDURE dbo.sp_GetPharmacistForLogin @UsernameOrEmail NVARCHAR(150)
AS EXEC dbo.sp_Internal_GetForLogin N'Pharmacist', @UsernameOrEmail;
GO

-- ====================================================================
-- SUPERADMIN PROFILE
-- ====================================================================
CREATE OR ALTER PROCEDURE dbo.sp_CreateSuperAdminProfile
    @UserId INT, @FirstName NVARCHAR(100), @LastName NVARCHAR(100) = NULL,
    @Phone NVARCHAR(20), @Email NVARCHAR(150) = NULL, @Designation NVARCHAR(100) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@UserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can have a SuperAdmin profile.', 16, 1); RETURN; END
    IF EXISTS (SELECT 1 FROM dbo.super_admin_profiles WHERE user_id = @UserId)
    BEGIN SELECT 409 AS StatusCode, N'SuperAdmin profile already exists.' AS Message; RETURN; END

    INSERT INTO dbo.super_admin_profiles (user_id, first_name, last_name, phone, email, designation)
    VALUES (@UserId, @FirstName, @LastName, @Phone, @Email, COALESCE(@Designation, N'System Administrator'));

    SELECT 201 AS StatusCode, SCOPE_IDENTITY() AS ProfileId, @UserId AS UserId,
           N'SuperAdmin profile created successfully.' AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_GetSuperAdminProfile @UserId INT
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.super_admin_profiles WHERE user_id = @UserId)
    BEGIN SELECT 404 AS StatusCode, N'SuperAdmin profile not found.' AS Message; RETURN; END

    SELECT 200 AS StatusCode, p.profile_id AS ProfileId, p.user_id AS UserId, u.username AS Username,
           p.first_name AS FirstName, p.last_name AS LastName, p.phone AS Phone, p.email AS Email,
           p.designation AS Designation, N'SuperAdmin profile retrieved successfully.' AS Message
    FROM dbo.super_admin_profiles p JOIN dbo.users u ON u.id = p.user_id
    WHERE p.user_id = @UserId;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_UpdateSuperAdminProfile
    @UserId INT, @FirstName NVARCHAR(100), @LastName NVARCHAR(100) = NULL,
    @Phone NVARCHAR(20), @Email NVARCHAR(150) = NULL, @Designation NVARCHAR(100) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.super_admin_profiles WHERE user_id = @UserId)
    BEGIN SELECT 404 AS StatusCode, N'SuperAdmin profile not found.' AS Message; RETURN; END

    UPDATE dbo.super_admin_profiles
    SET first_name = @FirstName, last_name = @LastName, phone = @Phone, email = @Email,
        designation = COALESCE(@Designation, designation)      -- NULL keeps the current value
    WHERE user_id = @UserId;

    SELECT 200 AS StatusCode, N'SuperAdmin profile updated successfully.' AS Message;
END
GO

-- ====================================================================
-- ADMIN PROFILE + ADMIN VIEWS
-- ====================================================================
CREATE OR ALTER PROCEDURE dbo.sp_CreateAdminProfile
    @UserId INT, @FirstName NVARCHAR(100), @LastName NVARCHAR(100) = NULL,
    @Phone NVARCHAR(20), @Email NVARCHAR(150) = NULL,
    @Designation NVARCHAR(100) = NULL, @Department NVARCHAR(100) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@UserId, N'Admin') = 0
    BEGIN RAISERROR('Only an Admin can have an Admin profile.', 16, 1); RETURN; END
    IF EXISTS (SELECT 1 FROM dbo.admin_profiles WHERE user_id = @UserId)
    BEGIN SELECT 409 AS StatusCode, N'Admin profile already exists.' AS Message; RETURN; END

    INSERT INTO dbo.admin_profiles (user_id, first_name, last_name, phone, email, designation, department)
    VALUES (@UserId, @FirstName, @LastName, @Phone, @Email,
            COALESCE(@Designation, N'Administrator'), COALESCE(@Department, N'General'));

    SELECT 201 AS StatusCode, SCOPE_IDENTITY() AS ProfileId, @UserId AS UserId,
           N'Admin profile created successfully.' AS Message;
END
GO

-- Admin or SuperAdmin. @PatientId NULL = every active patient (guests from landing-page booking included).
CREATE OR ALTER PROCEDURE dbo.sp_AdminViewPatientProfile
    @AdminUserId INT, @PatientId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@AdminUserId, N'Admin') = 0 AND dbo.fn_UserHasRole(@AdminUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only Admin or SuperAdmin users can view patient profiles.', 16, 1); RETURN; END

    SELECT 200 AS StatusCode, *
    FROM dbo.vw_Patients
    WHERE IsActive = 1 AND (@PatientId IS NULL OR PatientId = @PatientId)
    ORDER BY PatientId DESC;
END
GO

-- No parameters (the route itself is Admin/SuperAdmin only). One row per doctor slot;
-- doctors with no slots still appear once (slot columns NULL). "id" = the doctor's id.
CREATE OR ALTER PROCEDURE dbo.sp_AdminViewDoctorAvailability
AS
BEGIN
    SET NOCOUNT ON;
    SELECT d.DoctorId AS id, d.DoctorId, d.UserId, d.Username, d.DoctorName, d.Specialization,
           d.Phone, d.Email, d.OpdCabin, d.DutyStatus, d.AvailableDays, d.ShiftTime,
           a.id AS AvailabilityId, a.day_of_week AS DayOfWeek, a.start_time AS StartTime, a.end_time AS EndTime,
           a.slot_minutes AS SlotMinutes, COALESCE(a.consultation_fee, d.ConsultationFee) AS ConsultationFee
    FROM dbo.vw_Doctors d
    LEFT JOIN dbo.DoctorAvailability a ON a.doctor_id = d.DoctorId
    WHERE d.IsActive = 1
    ORDER BY d.DoctorId DESC, dbo.fn_DayOrder(a.day_of_week), a.start_time;
END
GO

-- ====================================================================
-- DOCTORS
-- ====================================================================
-- Shared update for sp_Doctor_UpdateProfile / sp_UpdateDoctorOwnProfile. Keeps the login email in sync.
CREATE OR ALTER PROCEDURE dbo.sp_Internal_SaveDoctorProfile
    @DoctorId INT,
    @FirstName NVARCHAR(50), @LastName NVARCHAR(50) = NULL, @Gender NVARCHAR(10) = NULL,
    @Phone NVARCHAR(20), @Email NVARCHAR(150) = NULL, @QualificationDegree NVARCHAR(255) = NULL,
    @Specialization NVARCHAR(100) = NULL, @YearsOfExperience INT = NULL,
    @ConsultationFee DECIMAL(10,2) = NULL, @AvailableDays NVARCHAR(50) = NULL, @ShiftTime NVARCHAR(20) = NULL,
    @OpdCabin NVARCHAR(50) = NULL, @DutyStatus NVARCHAR(30) = NULL, @RegistrationNumber NVARCHAR(50) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @UserId INT = (SELECT user_id FROM dbo.Doctors WHERE id = @DoctorId);

    IF @Email IS NOT NULL AND EXISTS (SELECT 1 FROM dbo.users WHERE email = LOWER(@Email) AND id <> ISNULL(@UserId, 0))
    BEGIN SELECT 409 AS StatusCode, N'Email already exists.' AS Message; RETURN; END

    BEGIN TRAN;
        UPDATE dbo.Doctors
        SET first_name = @FirstName, last_name = @LastName, gender = @Gender, phone = @Phone, email = LOWER(@Email),
            qualification_degree = @QualificationDegree, department_name = @Specialization,
            years_of_experience = @YearsOfExperience, consultation_fee = @ConsultationFee,
            available_days = @AvailableDays, shift_time = @ShiftTime, opd_cabin = @OpdCabin,
            duty_status = @DutyStatus, registration_number = @RegistrationNumber, updated_at = SYSDATETIME()
        WHERE id = @DoctorId;

        IF @UserId IS NOT NULL AND @Email IS NOT NULL
            UPDATE dbo.users SET email = LOWER(@Email), updated_at = SYSDATETIME() WHERE id = @UserId;
    COMMIT;

    SELECT 200 AS StatusCode, @DoctorId AS DoctorId, @UserId AS UserId, N'Doctor updated successfully' AS Message;
END
GO

-- SuperAdmin registers a doctor: login account + Doctors row in one transaction.
CREATE OR ALTER PROCEDURE dbo.sp_RegisterDoctor
    @CreatedByUserId INT, @Username NVARCHAR(50), @PasswordHash NVARCHAR(255),
    @FirstName NVARCHAR(50), @LastName NVARCHAR(50) = NULL, @Gender NVARCHAR(10) = NULL,
    @Phone NVARCHAR(20), @Email NVARCHAR(150), @QualificationDegree NVARCHAR(255) = NULL,
    @Specialization NVARCHAR(100) = NULL, @YearsOfExperience INT = NULL,
    @ConsultationFee DECIMAL(10,2) = NULL, @AvailableDays NVARCHAR(50) = NULL, @ShiftTime NVARCHAR(20) = NULL,
    @OpdCabin NVARCHAR(50) = NULL, @DutyStatus NVARCHAR(30) = NULL, @RegistrationNumber NVARCHAR(50) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF @CreatedByUserId IS NULL OR dbo.fn_UserHasRole(@CreatedByUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can register doctors.', 16, 1); RETURN; END
    IF EXISTS (SELECT 1 FROM dbo.users WHERE username = @Username OR email = LOWER(@Email))
    BEGIN SELECT 409 AS StatusCode, N'Username or email already exists.' AS Message; RETURN; END
    IF @RegistrationNumber IS NOT NULL AND EXISTS (SELECT 1 FROM dbo.Doctors WHERE registration_number = @RegistrationNumber)
    BEGIN SELECT 409 AS StatusCode, N'Registration number already exists.' AS Message; RETURN; END

    DECLARE @UserId INT, @DoctorId INT;
    BEGIN TRAN;
        INSERT INTO dbo.users (username, email, password_hash, created_by)
        VALUES (@Username, LOWER(@Email), @PasswordHash, @CreatedByUserId);
        SET @UserId = SCOPE_IDENTITY();
        INSERT INTO dbo.user_roles (user_id, role_id) SELECT @UserId, id FROM dbo.roles WHERE role_name = N'Doctor';

        INSERT INTO dbo.Doctors (user_id, first_name, last_name, gender, phone, email, qualification_degree,
                                 department_name, years_of_experience, consultation_fee, available_days, shift_time,
                                 opd_cabin, duty_status, registration_number, created_by)
        VALUES (@UserId, @FirstName, @LastName, @Gender, @Phone, LOWER(@Email), @QualificationDegree,
                @Specialization, @YearsOfExperience, @ConsultationFee, @AvailableDays, @ShiftTime,
                @OpdCabin, @DutyStatus, @RegistrationNumber, @CreatedByUserId);
        SET @DoctorId = SCOPE_IDENTITY();
    COMMIT;

    SELECT 201 AS StatusCode, @UserId AS UserId, @DoctorId AS DoctorId, N'Doctor registered successfully' AS Message;
END
GO

-- No parameters: the route is SuperAdmin-only. Newest first.
CREATE OR ALTER PROCEDURE dbo.sp_Doctor_GetAllDoctors
AS
BEGIN
    SET NOCOUNT ON;
    SELECT * FROM dbo.vw_Doctors WHERE IsActive = 1 ORDER BY DoctorId DESC;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Doctor_GetProfile
    @LoggedInUserId INT, @DoctorId INT
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can view doctor profiles.', 16, 1); RETURN; END
    SELECT * FROM dbo.vw_Doctors WHERE DoctorId = @DoctorId AND IsActive = 1;   -- no row -> API 404
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Doctor_UpdateProfile
    @LoggedInUserId INT, @DoctorId INT,
    @FirstName NVARCHAR(50), @LastName NVARCHAR(50) = NULL, @Gender NVARCHAR(10) = NULL,
    @Phone NVARCHAR(20), @Email NVARCHAR(150) = NULL, @QualificationDegree NVARCHAR(255) = NULL,
    @Specialization NVARCHAR(100) = NULL, @YearsOfExperience INT = NULL,
    @ConsultationFee DECIMAL(10,2) = NULL, @AvailableDays NVARCHAR(50) = NULL, @ShiftTime NVARCHAR(20) = NULL,
    @OpdCabin NVARCHAR(50) = NULL, @DutyStatus NVARCHAR(30) = NULL, @RegistrationNumber NVARCHAR(50) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can update doctor profiles.', 16, 1); RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.Doctors WHERE id = @DoctorId AND is_active = 1)
    BEGIN SELECT 404 AS StatusCode, N'Doctor not found.' AS Message; RETURN; END

    EXEC dbo.sp_Internal_SaveDoctorProfile @DoctorId, @FirstName, @LastName, @Gender, @Phone, @Email,
         @QualificationDegree, @Specialization, @YearsOfExperience, @ConsultationFee, @AvailableDays,
         @ShiftTime, @OpdCabin, @DutyStatus, @RegistrationNumber;
END
GO

-- Soft delete: the doctor disappears from lists and can no longer log in; appointment history stays.
CREATE OR ALTER PROCEDURE dbo.sp_Doctor_DeleteProfile
    @LoggedInUserId INT, @DoctorId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can delete doctor profiles.', 16, 1); RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.Doctors WHERE id = @DoctorId AND is_active = 1)
    BEGIN SELECT 404 AS StatusCode, N'Doctor not found.' AS Message; RETURN; END

    BEGIN TRAN;
        UPDATE dbo.Doctors SET is_active = 0, updated_at = SYSDATETIME() WHERE id = @DoctorId;
        UPDATE u SET is_active = 0, updated_at = SYSDATETIME()
        FROM dbo.users u JOIN dbo.Doctors d ON d.user_id = u.id WHERE d.id = @DoctorId;
    COMMIT;
    SELECT 200 AS StatusCode, @DoctorId AS DoctorId, N'Doctor deleted successfully' AS Message;
END
GO

-- The signed-in doctor's own profile.
CREATE OR ALTER PROCEDURE dbo.sp_GetDoctorProfileByUserId @UserId INT
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.Doctors WHERE user_id = @UserId AND is_active = 1)
    BEGIN SELECT 404 AS StatusCode, N'Doctor profile not found.' AS Message; RETURN; END
    SELECT 200 AS StatusCode, *, N'Doctor profile retrieved successfully.' AS Message
    FROM dbo.vw_Doctors WHERE UserId = @UserId;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_UpdateDoctorOwnProfile
    @UserId INT,
    @FirstName NVARCHAR(50), @LastName NVARCHAR(50) = NULL, @Gender NVARCHAR(10) = NULL,
    @Phone NVARCHAR(20), @Email NVARCHAR(150) = NULL, @QualificationDegree NVARCHAR(255) = NULL,
    @Specialization NVARCHAR(100) = NULL, @YearsOfExperience INT = NULL,
    @ConsultationFee DECIMAL(10,2) = NULL, @AvailableDays NVARCHAR(50) = NULL, @ShiftTime NVARCHAR(20) = NULL,
    @OpdCabin NVARCHAR(50) = NULL, @DutyStatus NVARCHAR(30) = NULL, @RegistrationNumber NVARCHAR(50) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @DoctorId INT = (SELECT id FROM dbo.Doctors WHERE user_id = @UserId AND is_active = 1);
    IF @DoctorId IS NULL
    BEGIN SELECT 404 AS StatusCode, N'Doctor profile not found.' AS Message; RETURN; END

    EXEC dbo.sp_Internal_SaveDoctorProfile @DoctorId, @FirstName, @LastName, @Gender, @Phone, @Email,
         @QualificationDegree, @Specialization, @YearsOfExperience, @ConsultationFee, @AvailableDays,
         @ShiftTime, @OpdCabin, @DutyStatus, @RegistrationNumber;
END
GO

-- ====================================================================
-- DOCTOR AVAILABILITY (dbo.DoctorAvailability)
-- ====================================================================
CREATE OR ALTER PROCEDURE dbo.sp_GetDoctorAvailability @DoctorId INT
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.Doctors WHERE id = @DoctorId AND is_active = 1)
    BEGIN SELECT 404 AS StatusCode, N'Doctor not found.' AS Message; RETURN; END

    SELECT id AS AvailabilityId, doctor_id AS DoctorId, day_of_week AS DayOfWeek,
           start_time AS StartTime, end_time AS EndTime, slot_minutes AS SlotMinutes,
           consultation_fee AS ConsultationFee
    FROM dbo.DoctorAvailability
    WHERE doctor_id = @DoctorId
    ORDER BY dbo.fn_DayOrder(day_of_week), start_time;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_CreateDoctorAvailability
    @LoggedInUserId INT, @DoctorId INT, @DayOfWeek NVARCHAR(10), @StartTime TIME(0), @EndTime TIME(0),
    @SlotMinutes INT, @ConsultationFee DECIMAL(10,2)
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0 AND dbo.fn_UserHasRole(@LoggedInUserId, N'Admin') = 0
    BEGIN RAISERROR('Only a SuperAdmin or Admin can manage doctor availability.', 16, 1); RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.Doctors WHERE id = @DoctorId AND is_active = 1)
    BEGIN SELECT 404 AS StatusCode, N'Doctor not found.' AS Message; RETURN; END
    IF @EndTime <= @StartTime
    BEGIN SELECT 400 AS StatusCode, N'End time must be after start time.' AS Message; RETURN; END
    IF EXISTS (SELECT 1 FROM dbo.DoctorAvailability
               WHERE doctor_id = @DoctorId AND day_of_week = @DayOfWeek
                 AND start_time < @EndTime AND end_time > @StartTime)
    BEGIN SELECT 409 AS StatusCode, N'This slot overlaps an existing slot for the doctor.' AS Message; RETURN; END

    INSERT INTO dbo.DoctorAvailability (doctor_id, day_of_week, start_time, end_time, slot_minutes, consultation_fee, created_by)
    VALUES (@DoctorId, @DayOfWeek, @StartTime, @EndTime, @SlotMinutes, @ConsultationFee, @LoggedInUserId);

    SELECT 201 AS StatusCode, SCOPE_IDENTITY() AS AvailabilityId, @DoctorId AS DoctorId,
           N'Doctor Availability Created Successfully' AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_UpdateDoctorAvailability
    @LoggedInUserId INT, @AvailabilityId INT, @DayOfWeek NVARCHAR(10), @StartTime TIME(0), @EndTime TIME(0),
    @SlotMinutes INT, @ConsultationFee DECIMAL(10,2)
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0 AND dbo.fn_UserHasRole(@LoggedInUserId, N'Admin') = 0
    BEGIN RAISERROR('Only a SuperAdmin or Admin can manage doctor availability.', 16, 1); RETURN; END
    DECLARE @DoctorId INT = (SELECT doctor_id FROM dbo.DoctorAvailability WHERE id = @AvailabilityId);
    IF @DoctorId IS NULL
    BEGIN SELECT 404 AS StatusCode, N'Availability slot not found.' AS Message; RETURN; END
    IF @EndTime <= @StartTime
    BEGIN SELECT 400 AS StatusCode, N'End time must be after start time.' AS Message; RETURN; END
    IF EXISTS (SELECT 1 FROM dbo.DoctorAvailability
               WHERE doctor_id = @DoctorId AND day_of_week = @DayOfWeek AND id <> @AvailabilityId
                 AND start_time < @EndTime AND end_time > @StartTime)
    BEGIN SELECT 409 AS StatusCode, N'This slot overlaps an existing slot for the doctor.' AS Message; RETURN; END

    UPDATE dbo.DoctorAvailability
    SET day_of_week = @DayOfWeek, start_time = @StartTime, end_time = @EndTime,
        slot_minutes = @SlotMinutes, consultation_fee = @ConsultationFee, updated_at = SYSDATETIME()
    WHERE id = @AvailabilityId;

    SELECT 200 AS StatusCode, @AvailabilityId AS AvailabilityId, @DoctorId AS DoctorId,
           N'Doctor Availability Updated Successfully' AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_DeleteDoctorAvailability
    @LoggedInUserId INT, @AvailabilityId INT
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0 AND dbo.fn_UserHasRole(@LoggedInUserId, N'Admin') = 0
    BEGIN RAISERROR('Only a SuperAdmin or Admin can manage doctor availability.', 16, 1); RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.DoctorAvailability WHERE id = @AvailabilityId)
    BEGIN SELECT 404 AS StatusCode, N'Availability slot not found.' AS Message; RETURN; END

    DELETE FROM dbo.DoctorAvailability WHERE id = @AvailabilityId;
    SELECT 200 AS StatusCode, @AvailabilityId AS AvailabilityId, N'Doctor Availability Deleted Successfully' AS Message;
END
GO

-- ====================================================================
-- PHARMACISTS (email lives on users)
-- ====================================================================
-- Runs inside the API's own transaction (account + profile), so it never rolls back by itself.
CREATE OR ALTER PROCEDURE dbo.sp_CreatePharmacistProfile
    @UserId INT, @FirstName NVARCHAR(75), @LastName NVARCHAR(75) = NULL, @Phone NVARCHAR(20),
    @ShiftStartTime TIME(0), @ShiftEndTime TIME(0), @CreatedByUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@CreatedByUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can create pharmacist profiles.', 16, 1); RETURN; END
    IF dbo.fn_UserHasRole(@UserId, N'Pharmacist') = 0
    BEGIN SELECT 400 AS StatusCode, N'UserId must belong to a Pharmacist account.' AS Message; RETURN; END
    IF EXISTS (SELECT 1 FROM dbo.Pharmacists WHERE user_id = @UserId)
    BEGIN SELECT 409 AS StatusCode, N'Pharmacist profile already exists.' AS Message; RETURN; END
    IF @ShiftEndTime <= @ShiftStartTime
    BEGIN SELECT 400 AS StatusCode, N'Shift end time must be after shift start time.' AS Message; RETURN; END

    INSERT INTO dbo.Pharmacists (user_id, first_name, last_name, phone, shift_start_time, shift_end_time, created_by)
    VALUES (@UserId, @FirstName, @LastName, @Phone, @ShiftStartTime, @ShiftEndTime, @CreatedByUserId);

    SELECT 201 AS StatusCode, SCOPE_IDENTITY() AS PharmacistId, @UserId AS UserId,
           N'Pharmacist profile created.' AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_GetPharmacistProfile @UserId INT
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.Pharmacists WHERE user_id = @UserId)
    BEGIN SELECT 404 AS StatusCode, N'Pharmacist profile not found.' AS Message; RETURN; END
    SELECT 200 AS StatusCode, *, N'Pharmacist profile retrieved successfully.' AS Message
    FROM dbo.vw_Pharmacists WHERE UserId = @UserId;
END
GO

-- SuperAdmin: name, phone and shift times of the pharmacist account @UserId.
CREATE OR ALTER PROCEDURE dbo.sp_UpdatePharmacistProfile
    @UserId INT, @FirstName NVARCHAR(75), @LastName NVARCHAR(75) = NULL, @Phone NVARCHAR(20),
    @ShiftStartTime TIME(0), @ShiftEndTime TIME(0), @UpdatedByUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@UpdatedByUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can update pharmacist profiles.', 16, 1); RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.Pharmacists WHERE user_id = @UserId)
    BEGIN SELECT 404 AS StatusCode, N'Pharmacist profile not found.' AS Message; RETURN; END
    IF @ShiftEndTime <= @ShiftStartTime
    BEGIN SELECT 400 AS StatusCode, N'Shift end time must be after shift start time.' AS Message; RETURN; END

    UPDATE dbo.Pharmacists
    SET first_name = @FirstName, last_name = @LastName, phone = @Phone,
        shift_start_time = @ShiftStartTime, shift_end_time = @ShiftEndTime,
        updated_by = @UpdatedByUserId, updated_at = SYSDATETIME()
    WHERE user_id = @UserId;

    SELECT 200 AS StatusCode, id AS PharmacistId, @UserId AS UserId, N'Pharmacist profile updated.' AS Message
    FROM dbo.Pharmacists WHERE user_id = @UserId;
END
GO

-- Shared by the pharmacist's own update and the SuperAdmin update. @Email NULL keeps the current one.
CREATE OR ALTER PROCEDURE dbo.sp_Internal_SavePharmacist
    @PharmacistId INT, @FirstName NVARCHAR(75), @LastName NVARCHAR(75) = NULL, @Phone NVARCHAR(20),
    @Email NVARCHAR(150) = NULL, @UpdatedByUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @UserId INT = (SELECT user_id FROM dbo.Pharmacists WHERE id = @PharmacistId);
    IF @Email IS NOT NULL AND EXISTS (SELECT 1 FROM dbo.users WHERE email = LOWER(@Email) AND id <> @UserId)
    BEGIN SELECT 409 AS StatusCode, N'Email already exists.' AS Message; RETURN; END

    BEGIN TRAN;
        UPDATE dbo.Pharmacists
        SET first_name = @FirstName, last_name = @LastName, phone = @Phone,
            updated_by = @UpdatedByUserId, updated_at = SYSDATETIME()
        WHERE id = @PharmacistId;
        IF @Email IS NOT NULL
            UPDATE dbo.users SET email = LOWER(@Email), updated_at = SYSDATETIME() WHERE id = @UserId;
    COMMIT;

    SELECT 200 AS StatusCode, @PharmacistId AS PharmacistId, @UserId AS UserId, N'Pharmacist updated.' AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_UpdatePharmacistOwnProfile
    @UserId INT, @FirstName NVARCHAR(75), @LastName NVARCHAR(75) = NULL, @Phone NVARCHAR(20), @Email NVARCHAR(150)
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @PharmacistId INT = (SELECT id FROM dbo.Pharmacists WHERE user_id = @UserId);
    IF @PharmacistId IS NULL
    BEGIN SELECT 404 AS StatusCode, N'Pharmacist profile not found.' AS Message; RETURN; END
    EXEC dbo.sp_Internal_SavePharmacist @PharmacistId, @FirstName, @LastName, @Phone, @Email, @UserId;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_SuperAdmin_GetPharmacists @LoggedInUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can list pharmacists.', 16, 1); RETURN; END
    SELECT * FROM dbo.vw_Pharmacists ORDER BY PharmacistId DESC;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_SuperAdmin_GetPharmacistById @LoggedInUserId INT, @PharmacistId INT
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can view pharmacists.', 16, 1); RETURN; END
    SELECT * FROM dbo.vw_Pharmacists WHERE PharmacistId = @PharmacistId;   -- no row -> API 404
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_SuperAdmin_UpdatePharmacist
    @LoggedInUserId INT, @PharmacistId INT, @FirstName NVARCHAR(75), @LastName NVARCHAR(75) = NULL,
    @Phone NVARCHAR(20), @Email NVARCHAR(150) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can update pharmacists.', 16, 1); RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.Pharmacists WHERE id = @PharmacistId)
    BEGIN SELECT 404 AS StatusCode, N'Pharmacist not found.' AS Message; RETURN; END
    EXEC dbo.sp_Internal_SavePharmacist @PharmacistId, @FirstName, @LastName, @Phone, @Email, @LoggedInUserId;
END
GO

-- ====================================================================
-- PATIENTS
-- ====================================================================
-- Account + profile in one transaction. A guest record from landing-page booking with the same email
-- is claimed (linked to the new login) instead of creating a duplicate patient.
CREATE OR ALTER PROCEDURE dbo.sp_RegisterPatient
    @Username NVARCHAR(50), @PasswordHash NVARCHAR(255), @PatientMRN NVARCHAR(50),
    @FirstName NVARCHAR(100), @LastName NVARCHAR(100) = NULL, @DateOfBirth DATE, @Gender NVARCHAR(10),
    @Phone NVARCHAR(20), @Email NVARCHAR(150), @Address NVARCHAR(500) = NULL,
    @BloodGroup NVARCHAR(5) = NULL, @Height DECIMAL(5,1) = NULL, @Weight DECIMAL(5,1) = NULL,
    @Allergies NVARCHAR(1000) = NULL, @RelativeName NVARCHAR(100) = NULL,
    @RelativeRelationship NVARCHAR(50) = NULL, @RelativePhone NVARCHAR(20) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Email = LOWER(LTRIM(RTRIM(@Email)));

    IF @Email IS NULL OR @Email = ''
    BEGIN SELECT 400 AS StatusCode, N'Email is required.' AS Message; RETURN; END
    IF @DateOfBirth > CAST(GETDATE() AS DATE)
    BEGIN SELECT 400 AS StatusCode, N'Date of birth cannot be in the future.' AS Message; RETURN; END
    IF EXISTS (SELECT 1 FROM dbo.users WHERE username = @Username OR email = @Email)
    BEGIN SELECT 409 AS StatusCode, N'Username or email already exists.' AS Message; RETURN; END

    DECLARE @UserId INT, @PatientId INT;
    BEGIN TRAN;
        INSERT INTO dbo.users (username, email, password_hash) VALUES (@Username, @Email, @PasswordHash);
        SET @UserId = SCOPE_IDENTITY();
        INSERT INTO dbo.user_roles (user_id, role_id) SELECT @UserId, id FROM dbo.roles WHERE role_name = N'Patient';

        SELECT TOP (1) @PatientId = id, @PatientMRN = patient_mrn
        FROM dbo.Patients WITH (UPDLOCK, HOLDLOCK)
        WHERE user_id IS NULL AND is_active = 1 AND LOWER(email) = @Email
        ORDER BY id;

        IF @PatientId IS NOT NULL
            UPDATE dbo.Patients
            SET user_id = @UserId, first_name = @FirstName, last_name = @LastName, date_of_birth = @DateOfBirth,
                gender = @Gender, phone = @Phone, email = @Email, address = @Address, blood_group = @BloodGroup,
                height = @Height, weight = @Weight, allergies = @Allergies, relative_name = @RelativeName,
                relative_relationship = @RelativeRelationship, relative_phone = @RelativePhone,
                updated_at = SYSDATETIME()
            WHERE id = @PatientId;
        ELSE
        BEGIN
            INSERT INTO dbo.Patients (user_id, patient_mrn, first_name, last_name, date_of_birth, gender, phone, email,
                                      address, blood_group, height, weight, allergies,
                                      relative_name, relative_relationship, relative_phone)
            VALUES (@UserId, @PatientMRN, @FirstName, @LastName, @DateOfBirth, @Gender, @Phone, @Email,
                    @Address, @BloodGroup, @Height, @Weight, @Allergies,
                    @RelativeName, @RelativeRelationship, @RelativePhone);
            SET @PatientId = SCOPE_IDENTITY();
        END
    COMMIT;

    SELECT 201 AS StatusCode, @UserId AS UserId, @PatientId AS PatientId, @PatientMRN AS PatientMRN,
           N'Patient registered successfully.' AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_GetPatientProfile @UserId INT
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.Patients WHERE user_id = @UserId)
    BEGIN SELECT 404 AS StatusCode, N'Patient profile not found.' AS Message; RETURN; END
    SELECT 200 AS StatusCode, *, N'Patient profile retrieved successfully.' AS Message
    FROM dbo.vw_Patients WHERE UserId = @UserId;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_UpdatePatientProfile
    @UserId INT,
    @FirstName NVARCHAR(100), @LastName NVARCHAR(100) = NULL, @DateOfBirth DATE, @Gender NVARCHAR(10),
    @Phone NVARCHAR(20), @Email NVARCHAR(150) = NULL, @Address NVARCHAR(500) = NULL,
    @BloodGroup NVARCHAR(5) = NULL, @Height DECIMAL(5,1) = NULL, @Weight DECIMAL(5,1) = NULL,
    @Allergies NVARCHAR(1000) = NULL, @RelativeName NVARCHAR(100) = NULL,
    @RelativeRelationship NVARCHAR(50) = NULL, @RelativePhone NVARCHAR(20) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Email = NULLIF(LOWER(LTRIM(RTRIM(@Email))), N'');
    IF NOT EXISTS (SELECT 1 FROM dbo.Patients WHERE user_id = @UserId)
    BEGIN SELECT 404 AS StatusCode, N'Patient profile not found.' AS Message; RETURN; END
    IF @DateOfBirth > CAST(GETDATE() AS DATE)
    BEGIN SELECT 400 AS StatusCode, N'Date of birth cannot be in the future.' AS Message; RETURN; END
    IF @Email IS NOT NULL AND EXISTS (SELECT 1 FROM dbo.users WHERE email = @Email AND id <> @UserId)
    BEGIN SELECT 409 AS StatusCode, N'Email already exists.' AS Message; RETURN; END

    BEGIN TRAN;
        UPDATE dbo.Patients
        SET first_name = @FirstName, last_name = @LastName, date_of_birth = @DateOfBirth, gender = @Gender,
            phone = @Phone, email = COALESCE(@Email, email), address = @Address, blood_group = @BloodGroup,
            height = @Height, weight = @Weight, allergies = @Allergies, relative_name = @RelativeName,
            relative_relationship = @RelativeRelationship, relative_phone = @RelativePhone,
            updated_at = SYSDATETIME()
        WHERE user_id = @UserId;
        IF @Email IS NOT NULL
            UPDATE dbo.users SET email = @Email, updated_at = SYSDATETIME() WHERE id = @UserId;
    COMMIT;

    SELECT 200 AS StatusCode, N'Patient profile updated successfully.' AS Message;
END
GO

-- ====================================================================
-- APPOINTMENTS  (status: Scheduled, Rescheduled, Completed, Cancelled, NoShow)
-- ====================================================================
-- Shared booking rules for patient + SuperAdmin booking (the landing-page procedure has its own copy).
CREATE OR ALTER PROCEDURE dbo.sp_Internal_BookAppointment
    @PatientId INT, @DoctorId INT, @AppointmentDateTime DATETIME2(0), @Reason NVARCHAR(500) = NULL,
    @CreatedByUserId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.Patients WHERE id = @PatientId AND is_active = 1)
    BEGIN SELECT 404 AS StatusCode, N'Patient not found.' AS Message; RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.Doctors WHERE id = @DoctorId AND is_active = 1)
    BEGIN SELECT 404 AS StatusCode, N'Doctor not found.' AS Message; RETURN; END
    IF @AppointmentDateTime <= SYSDATETIME()
    BEGIN SELECT 400 AS StatusCode, N'Appointment must be in the future.' AS Message; RETURN; END

    BEGIN TRAN;
        IF EXISTS (SELECT 1 FROM dbo.Appointments WITH (UPDLOCK, HOLDLOCK)
                   WHERE doctor_id = @DoctorId AND appointment_datetime = @AppointmentDateTime
                     AND status IN (N'Scheduled', N'Rescheduled'))
        BEGIN
            ROLLBACK;
            SELECT 409 AS StatusCode, N'This appointment slot is already booked.' AS Message; RETURN;
        END
        IF EXISTS (SELECT 1 FROM dbo.Appointments WITH (UPDLOCK, HOLDLOCK)
                   WHERE patient_id = @PatientId AND appointment_datetime = @AppointmentDateTime
                     AND status IN (N'Scheduled', N'Rescheduled'))
        BEGIN
            ROLLBACK;
            SELECT 409 AS StatusCode, N'The patient already has an appointment at this time.' AS Message; RETURN;
        END

        INSERT INTO dbo.Appointments (patient_id, doctor_id, appointment_datetime, status, reason, created_by)
        VALUES (@PatientId, @DoctorId, @AppointmentDateTime, N'Scheduled', @Reason, @CreatedByUserId);
        DECLARE @AppointmentId INT = SCOPE_IDENTITY();
    COMMIT;

    SELECT 201 AS StatusCode, @AppointmentId AS AppointmentId, @PatientId AS PatientId, @DoctorId AS DoctorId,
           @AppointmentDateTime AS AppointmentDateTime, N'Scheduled' AS Status,
           N'Appointment booked successfully.' AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_BookAppointment
    @UserId INT, @DoctorId INT, @AppointmentDateTime DATETIME2(0), @Reason NVARCHAR(500) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @PatientId INT = (SELECT id FROM dbo.Patients WHERE user_id = @UserId AND is_active = 1);
    IF @PatientId IS NULL
    BEGIN SELECT 404 AS StatusCode, N'Patient profile not found.' AS Message; RETURN; END
    EXEC dbo.sp_Internal_BookAppointment @PatientId, @DoctorId, @AppointmentDateTime, @Reason, @UserId;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_GetPatientAppointments @UserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT AppointmentId, PatientId, PatientMRN, DoctorId, DoctorName, Specialization,
           AppointmentDateTime, Reason, Status, CreatedAt
    FROM dbo.vw_Appointments
    WHERE PatientUserId = @UserId
    ORDER BY AppointmentDateTime DESC;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_CancelAppointment @UserId INT, @AppointmentId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Status NVARCHAR(20) = (SELECT Status FROM dbo.vw_Appointments
                                    WHERE AppointmentId = @AppointmentId AND PatientUserId = @UserId);
    IF @Status IS NULL
    BEGIN SELECT 404 AS StatusCode, N'Appointment not found.' AS Message; RETURN; END
    IF @Status NOT IN (N'Scheduled', N'Rescheduled')
    BEGIN SELECT 409 AS StatusCode, CONCAT(N'This appointment is already ', @Status, N' and cannot be cancelled.') AS Message; RETURN; END

    UPDATE dbo.Appointments SET status = N'Cancelled', updated_at = SYSDATETIME() WHERE id = @AppointmentId;
    SELECT 200 AS StatusCode, @AppointmentId AS AppointmentId, N'Cancelled' AS Status,
           N'Appointment cancelled successfully.' AS Message;
END
GO

-- Every filter optional (NULL = no filter). @ToDate is inclusive.
CREATE OR ALTER PROCEDURE dbo.sp_SuperAdmin_GetAppointments
    @LoggedInUserId INT, @FromDate DATE = NULL, @ToDate DATE = NULL,
    @DoctorId INT = NULL, @PatientId INT = NULL, @Status NVARCHAR(20) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can list appointments.', 16, 1); RETURN; END

    SELECT * FROM dbo.vw_Appointments
    WHERE (@FromDate IS NULL OR AppointmentDateTime >= @FromDate)
      AND (@ToDate IS NULL OR AppointmentDateTime < DATEADD(DAY, 1, CAST(@ToDate AS DATETIME2(0))))
      AND (@DoctorId IS NULL OR DoctorId = @DoctorId)
      AND (@PatientId IS NULL OR PatientId = @PatientId)
      AND (@Status IS NULL OR Status = @Status)
    ORDER BY AppointmentDateTime DESC;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_SuperAdmin_GetAppointmentById @LoggedInUserId INT, @AppointmentId INT
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can view appointments.', 16, 1); RETURN; END
    SELECT * FROM dbo.vw_Appointments WHERE AppointmentId = @AppointmentId;   -- no row -> API 404
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_SuperAdmin_BookAppointment
    @LoggedInUserId INT, @DoctorId INT, @PatientId INT, @AppointmentDateTime DATETIME2(0), @Reason NVARCHAR(500) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can book appointments for patients.', 16, 1); RETURN; END
    EXEC dbo.sp_Internal_BookAppointment @PatientId, @DoctorId, @AppointmentDateTime, @Reason, @LoggedInUserId;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_RescheduleAppointment
    @LoggedInUserId INT, @AppointmentId INT, @NewAppointmentDateTime DATETIME2(0)
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0 AND dbo.fn_UserHasRole(@LoggedInUserId, N'Admin') = 0
    BEGIN RAISERROR('Only a SuperAdmin or Admin can reschedule appointments.', 16, 1); RETURN; END

    DECLARE @Status NVARCHAR(20), @DoctorId INT, @PatientId INT;
    SELECT @Status = status, @DoctorId = doctor_id, @PatientId = patient_id FROM dbo.Appointments WHERE id = @AppointmentId;
    IF @Status IS NULL
    BEGIN SELECT 404 AS StatusCode, N'Appointment not found.' AS Message; RETURN; END
    IF @Status NOT IN (N'Scheduled', N'Rescheduled')
    BEGIN SELECT 409 AS StatusCode, CONCAT(N'This appointment is already ', @Status, N' and cannot be rescheduled.') AS Message; RETURN; END
    IF @NewAppointmentDateTime <= SYSDATETIME()
    BEGIN SELECT 400 AS StatusCode, N'Appointment must be in the future.' AS Message; RETURN; END

    BEGIN TRAN;
        IF EXISTS (SELECT 1 FROM dbo.Appointments WITH (UPDLOCK, HOLDLOCK)
                   WHERE id <> @AppointmentId AND appointment_datetime = @NewAppointmentDateTime
                     AND (doctor_id = @DoctorId OR patient_id = @PatientId)
                     AND status IN (N'Scheduled', N'Rescheduled'))
        BEGIN
            ROLLBACK;
            SELECT 409 AS StatusCode, N'The doctor or patient is already booked at this time.' AS Message; RETURN;
        END
        UPDATE dbo.Appointments
        SET appointment_datetime = @NewAppointmentDateTime, status = N'Rescheduled', updated_at = SYSDATETIME()
        WHERE id = @AppointmentId;
    COMMIT;

    SELECT 200 AS StatusCode, @AppointmentId AS AppointmentId, @NewAppointmentDateTime AS AppointmentDateTime,
           N'Rescheduled' AS Status, N'Appointment rescheduled successfully.' AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_UpdateAppointmentStatus
    @LoggedInUserId INT, @AppointmentId INT, @Status NVARCHAR(20)
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0 AND dbo.fn_UserHasRole(@LoggedInUserId, N'Admin') = 0
    BEGIN RAISERROR('Only a SuperAdmin or Admin can change appointment status.', 16, 1); RETURN; END
    IF @Status NOT IN (N'Scheduled', N'Rescheduled', N'Completed', N'Cancelled', N'NoShow')
    BEGIN SELECT 400 AS StatusCode, N'Status must be Scheduled, Rescheduled, Completed, Cancelled or NoShow.' AS Message; RETURN; END

    DECLARE @Current NVARCHAR(20) = (SELECT status FROM dbo.Appointments WHERE id = @AppointmentId);
    IF @Current IS NULL
    BEGIN SELECT 404 AS StatusCode, N'Appointment not found.' AS Message; RETURN; END
    IF @Current IN (N'Completed', N'Cancelled', N'NoShow')
    BEGIN SELECT 409 AS StatusCode, CONCAT(N'This appointment is already ', @Current, N'.') AS Message; RETURN; END

    UPDATE dbo.Appointments SET status = @Status, updated_at = SYSDATETIME() WHERE id = @AppointmentId;
    SELECT 200 AS StatusCode, @AppointmentId AS AppointmentId, @Status AS Status,
           N'Appointment status updated successfully.' AS Message;
END
GO

/*
  sp_BookAppointmentFromLandingPage  (DB team's procedure, unchanged)
  Public booking from the landing page, for BOTH:
    - existing patients (registered or earlier guest bookings) -> appointment is added to their existing patient record
    - new people (never registered)                            -> a guest patient (no login, user_id NULL) is created first
  Existing patient = active patient with the same email, or with the same phone AND date of birth.
  (Phone alone isn't enough: family members often share one number.)
  Returns IsNewPatient = 1 when a guest record was created, 0 when an existing patient was used.
  Gender: 'Male' / 'Female' / 'Other' (same as sp_RegisterPatient).
*/
CREATE OR ALTER PROCEDURE dbo.sp_BookAppointmentFromLandingPage
    @FullName NVARCHAR(200),
    @Email VARCHAR(150) = NULL,
    @Phone VARCHAR(20),
    @DateOfBirth DATE,
    @Gender VARCHAR(20),
    @DoctorId BIGINT,
    @AppointmentDateTime DATETIME2,
    @Reason NVARCHAR(500) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @PatientId BIGINT;
    DECLARE @AppointmentId BIGINT;
    DECLARE @PatientMRN VARCHAR(50);
    DECLARE @IsNewPatient BIT = 0;
    DECLARE @FirstName NVARCHAR(200);
    DECLARE @LastName NVARCHAR(200);

    BEGIN TRY
        -- 1. Required details
        SET @FullName = LTRIM(RTRIM(@FullName));
        SET @Phone = LTRIM(RTRIM(@Phone));
        SET @Email = NULLIF(LOWER(LTRIM(RTRIM(@Email))), '');
        SET @Gender = LTRIM(RTRIM(@Gender));

        IF @FullName IS NULL OR @FullName = ''
           OR @Phone IS NULL OR @Phone = ''
           OR @DateOfBirth IS NULL
           OR @Gender IS NULL OR @Gender = ''
           OR @DoctorId IS NULL
           OR @AppointmentDateTime IS NULL
        BEGIN
            SELECT 400 AS StatusCode, 'Required booking details are missing.' AS Message;
            RETURN;
        END;

        -- 2. Date of birth
        IF @DateOfBirth > CAST(GETDATE() AS DATE)
        BEGIN
            SELECT 400 AS StatusCode, 'Date of birth cannot be in the future.' AS Message;
            RETURN;
        END;

        -- 3. Gender (same values as patient registration)
        IF @Gender NOT IN ('Male', 'Female', 'Other')
        BEGIN
            SELECT 400 AS StatusCode, 'Gender must be Male, Female or Other.' AS Message;
            RETURN;
        END;

        -- 4. Appointment time
        IF @AppointmentDateTime <= SYSDATETIME()
        BEGIN
            SELECT 400 AS StatusCode, 'Appointment must be in the future.' AS Message;
            RETURN;
        END;

        -- 5. Doctor
        IF NOT EXISTS (SELECT 1 FROM dbo.Doctors WHERE id = @DoctorId AND is_active = 1)
        BEGIN
            SELECT 400 AS StatusCode, 'Doctor does not exist or is inactive.' AS Message;
            RETURN;
        END;

        BEGIN TRANSACTION;

        -- 6. Slot already taken?
        IF EXISTS
        (
            SELECT 1
            FROM dbo.Appointments WITH (UPDLOCK, HOLDLOCK)
            WHERE doctor_id = @DoctorId
              AND appointment_datetime = @AppointmentDateTime
              AND status IN ('Scheduled', 'Rescheduled')
        )
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT 409 AS StatusCode, 'This appointment slot is already booked.' AS Message;
            RETURN;
        END;

        -- 7. Existing patient? Prefer a registered one (has a login) over an earlier guest record.
        --    UPDLOCK/HOLDLOCK: two simultaneous bookings by the same new person can't both create a record.
        SELECT TOP (1)
               @PatientId = id,
               @PatientMRN = patient_mrn
        FROM dbo.Patients WITH (UPDLOCK, HOLDLOCK)
        WHERE is_active = 1
          AND (
                (@Email IS NOT NULL AND LOWER(email) = @Email)
             OR (phone = @Phone AND date_of_birth = @DateOfBirth)
              )
        ORDER BY CASE WHEN user_id IS NOT NULL THEN 0 ELSE 1 END, id;

        -- 8. New person: create a guest patient (no login account)
        IF @PatientId IS NULL
        BEGIN
            SET @FirstName = LEFT(@FullName, CHARINDEX(' ', @FullName + ' ') - 1);
            SET @LastName = NULLIF(LTRIM(SUBSTRING(@FullName, CHARINDEX(' ', @FullName + ' '), 200)), '');
            SET @PatientMRN = 'G' + CONVERT(CHAR(8), GETDATE(), 112) + REPLACE(CONVERT(VARCHAR(36), NEWID()), '-', '');

            INSERT INTO dbo.Patients
                (user_id, patient_mrn, first_name, last_name, date_of_birth, gender, phone, email, address, is_active)
            VALUES
                (NULL, @PatientMRN, @FirstName, @LastName, @DateOfBirth, @Gender, @Phone, @Email, NULL, 1);

            SET @PatientId = CONVERT(BIGINT, SCOPE_IDENTITY());
            SET @IsNewPatient = 1;
        END;

        -- 9. Same patient can't hold two appointments at the same time (with any doctor)
        IF EXISTS
        (
            SELECT 1
            FROM dbo.Appointments
            WHERE patient_id = @PatientId
              AND appointment_datetime = @AppointmentDateTime
              AND status IN ('Scheduled', 'Rescheduled')
        )
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT 409 AS StatusCode, 'You already have an appointment at this time.' AS Message;
            RETURN;
        END;

        -- 10. The appointment
        INSERT INTO dbo.Appointments (patient_id, doctor_id, appointment_datetime, status, reason)
        VALUES (@PatientId, @DoctorId, @AppointmentDateTime, 'Scheduled', @Reason);

        SET @AppointmentId = CONVERT(BIGINT, SCOPE_IDENTITY());

        COMMIT TRANSACTION;

        -- 11. Confirmation
        SELECT
            201 AS StatusCode,
            'Appointment booked successfully.' AS Message,
            @AppointmentId AS AppointmentId,
            @PatientId AS PatientId,
            @PatientMRN AS PatientMRN,
            @IsNewPatient AS IsNewPatient,
            @DoctorId AS DoctorId,
            @AppointmentDateTime AS AppointmentDateTime,
            'Scheduled' AS AppointmentStatus;
    END TRY
    BEGIN CATCH
        IF XACT_STATE() <> 0
            ROLLBACK TRANSACTION;

        SELECT 500 AS StatusCode, ERROR_MESSAGE() AS Message;
    END CATCH;
END;
GO

-- ====================================================================
-- PATIENT DOCUMENTS
-- ====================================================================
CREATE OR ALTER PROCEDURE dbo.sp_AddPatientDocument
    @UserId INT, @DocumentName NVARCHAR(200), @DocumentSource NVARCHAR(20), @DocumentType NVARCHAR(20),
    @FileName NVARCHAR(255), @FilePath NVARCHAR(500), @FileType NVARCHAR(100) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @PatientId INT = (SELECT id FROM dbo.Patients WHERE user_id = @UserId AND is_active = 1);
    IF @PatientId IS NULL
    BEGIN SELECT 404 AS StatusCode, N'Patient profile not found.' AS Message; RETURN; END
    IF @DocumentSource NOT IN (N'Present', N'Past')
    BEGIN SELECT 400 AS StatusCode, N'Document source must be Present or Past.' AS Message; RETURN; END
    IF @DocumentType NOT IN (N'Clinical', N'Surgical', N'Prescription', N'Report')
    BEGIN SELECT 400 AS StatusCode, N'Document type must be Clinical, Surgical, Prescription or Report.' AS Message; RETURN; END

    INSERT INTO dbo.PatientDocuments (patient_id, document_name, document_source, document_type, file_name, file_path, file_type)
    VALUES (@PatientId, @DocumentName, @DocumentSource, @DocumentType, @FileName, @FilePath, @FileType);

    SELECT 201 AS StatusCode, SCOPE_IDENTITY() AS DocumentId, N'Document uploaded successfully.' AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_GetPatientDocuments @UserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT 200 AS StatusCode, d.id AS DocumentId, d.document_name AS DocumentName,
           d.document_source AS DocumentSource, d.document_type AS DocumentType, d.file_name AS FileName,
           d.file_path AS FilePath, d.file_type AS FileType, d.uploaded_at AS UploadedAt
    FROM dbo.PatientDocuments d
    JOIN dbo.Patients p ON p.id = d.patient_id
    WHERE p.user_id = @UserId
    ORDER BY d.uploaded_at DESC, d.id DESC;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_GetPatientDocumentById @UserId INT, @DocumentId INT
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.PatientDocuments d JOIN dbo.Patients p ON p.id = d.patient_id
                   WHERE d.id = @DocumentId AND p.user_id = @UserId)
    BEGIN SELECT 404 AS StatusCode, N'Document not found.' AS Message; RETURN; END

    SELECT 200 AS StatusCode, d.id AS DocumentId, d.document_name AS DocumentName,
           d.document_source AS DocumentSource, d.document_type AS DocumentType, d.file_name AS FileName,
           d.file_path AS FilePath, d.file_type AS FileType, d.uploaded_at AS UploadedAt
    FROM dbo.PatientDocuments d
    JOIN dbo.Patients p ON p.id = d.patient_id
    WHERE d.id = @DocumentId AND p.user_id = @UserId;
END
GO

-- ====================================================================
-- SUPERADMIN USER MANAGEMENT
-- ====================================================================
CREATE OR ALTER PROCEDURE dbo.sp_SuperAdmin_GetUsers
    @LoggedInUserId INT, @RoleName NVARCHAR(50) = NULL, @IsActive BIT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can list users.', 16, 1); RETURN; END

    SELECT u.id AS UserId, u.username AS Username, u.email AS Email, r.role_name AS RoleName,
           u.is_active AS IsActive, u.is_locked AS IsLocked, u.created_at AS CreatedAt
    FROM dbo.users u
    LEFT JOIN dbo.user_roles ur ON ur.user_id = u.id AND ur.is_active = 1
    LEFT JOIN dbo.roles r ON r.id = ur.role_id
    WHERE (@RoleName IS NULL OR r.role_name = @RoleName)
      AND (@IsActive IS NULL OR u.is_active = @IsActive)
    ORDER BY u.id DESC;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_SuperAdmin_GetUserById
    @LoggedInUserId INT, @UserId INT
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can view users.', 16, 1); RETURN; END

    SELECT u.id AS UserId, u.username AS Username, u.email AS Email, r.role_name AS RoleName,
           u.is_active AS IsActive, u.is_locked AS IsLocked, u.created_at AS CreatedAt
    FROM dbo.users u
    LEFT JOIN dbo.user_roles ur ON ur.user_id = u.id AND ur.is_active = 1
    LEFT JOIN dbo.roles r ON r.id = ur.role_id
    WHERE u.id = @UserId;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_SuperAdmin_UpdateUser
    @LoggedInUserId INT, @UserId INT, @Username NVARCHAR(50), @Email NVARCHAR(150)
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can update users.', 16, 1); RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.users WHERE id = @UserId)
    BEGIN SELECT 404 AS StatusCode, N'User not found.' AS Message; RETURN; END
    IF EXISTS (SELECT 1 FROM dbo.users WHERE id <> @UserId AND (username = @Username OR email = LOWER(@Email)))
    BEGIN SELECT 409 AS StatusCode, N'Username or email already exists.' AS Message; RETURN; END

    UPDATE dbo.users SET username = @Username, email = LOWER(@Email), updated_at = SYSDATETIME() WHERE id = @UserId;
    SELECT 200 AS StatusCode, N'User updated successfully.' AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_SuperAdmin_SetUserActive
    @LoggedInUserId INT, @UserId INT, @IsActive BIT
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can activate or deactivate users.', 16, 1); RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.users WHERE id = @UserId)
    BEGIN SELECT 404 AS StatusCode, N'User not found.' AS Message; RETURN; END
    IF @UserId = @LoggedInUserId AND @IsActive = 0
    BEGIN SELECT 400 AS StatusCode, N'You cannot deactivate your own account.' AS Message; RETURN; END

    UPDATE dbo.users SET is_active = @IsActive, updated_at = SYSDATETIME() WHERE id = @UserId;
    SELECT 200 AS StatusCode,
           CASE WHEN @IsActive = 1 THEN N'User activated successfully.' ELSE N'User deactivated successfully.' END AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_SuperAdmin_SetUserLock
    @LoggedInUserId INT, @UserId INT, @IsLocked BIT
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can lock or unlock users.', 16, 1); RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.users WHERE id = @UserId)
    BEGIN SELECT 404 AS StatusCode, N'User not found.' AS Message; RETURN; END
    IF @UserId = @LoggedInUserId AND @IsLocked = 1
    BEGIN SELECT 400 AS StatusCode, N'You cannot lock your own account.' AS Message; RETURN; END

    UPDATE dbo.users SET is_locked = @IsLocked, updated_at = SYSDATETIME() WHERE id = @UserId;
    SELECT 200 AS StatusCode,
           CASE WHEN @IsLocked = 1 THEN N'User locked successfully.' ELSE N'User unlocked successfully.' END AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_SuperAdmin_ResetPassword
    @LoggedInUserId INT, @UserId INT, @PasswordHash NVARCHAR(255)
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can reset passwords.', 16, 1); RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.users WHERE id = @UserId)
    BEGIN SELECT 404 AS StatusCode, N'User not found.' AS Message; RETURN; END

    UPDATE dbo.users SET password_hash = @PasswordHash, updated_at = SYSDATETIME() WHERE id = @UserId;
    SELECT 200 AS StatusCode, N'Password reset successfully.' AS Message;
END
GO

-- Hard delete: the user and everything hanging off them (no cascades in the schema).
CREATE OR ALTER PROCEDURE dbo.sp_SuperAdmin_DeleteUser
    @LoggedInUserId INT, @UserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can delete users.', 16, 1); RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.users WHERE id = @UserId)
    BEGIN SELECT 404 AS StatusCode, N'User not found.' AS Message; RETURN; END
    IF @UserId = @LoggedInUserId
    BEGIN SELECT 400 AS StatusCode, N'You cannot delete your own account.' AS Message; RETURN; END

    DECLARE @PatientIds TABLE (id INT PRIMARY KEY);
    DECLARE @DoctorIds  TABLE (id INT PRIMARY KEY);
    INSERT INTO @PatientIds SELECT id FROM dbo.Patients WHERE user_id = @UserId;
    INSERT INTO @DoctorIds  SELECT id FROM dbo.Doctors  WHERE user_id = @UserId;

    BEGIN TRAN;
        DELETE FROM dbo.Appointments
            WHERE patient_id IN (SELECT id FROM @PatientIds) OR doctor_id IN (SELECT id FROM @DoctorIds);
        DELETE FROM dbo.PatientDocuments   WHERE patient_id IN (SELECT id FROM @PatientIds);
        DELETE FROM dbo.DoctorAvailability WHERE doctor_id  IN (SELECT id FROM @DoctorIds);
        DELETE FROM dbo.Patients             WHERE user_id = @UserId;
        DELETE FROM dbo.Doctors              WHERE user_id = @UserId;
        DELETE FROM dbo.Pharmacists          WHERE user_id = @UserId;
        DELETE FROM dbo.admin_profiles       WHERE user_id = @UserId;
        DELETE FROM dbo.super_admin_profiles WHERE user_id = @UserId;
        DELETE FROM dbo.user_roles           WHERE user_id = @UserId;
        DELETE FROM dbo.users                WHERE id = @UserId;
    COMMIT;

    SELECT 200 AS StatusCode, N'User deleted successfully.' AS Message;
END
GO

-- Stand-ins from older versions that the backend no longer calls.
DROP PROCEDURE IF EXISTS dbo.sp_CreatePatientProfile, dbo.sp_Doctor_CreateProfile;
GO

PRINT 'Procedures ready.';
GO
