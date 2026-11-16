-- DOCTORS
-- Safe to re-run (CREATE OR ALTER). Conventions + run order: see README.md in this folder.
USE HIMS_DEV;
GO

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
