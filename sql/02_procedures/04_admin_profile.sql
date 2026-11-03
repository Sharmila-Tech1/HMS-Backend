-- ADMIN PROFILE + ADMIN VIEWS
-- Safe to re-run (CREATE OR ALTER). Conventions + run order: see README.md in this folder.
USE HIMS_DEV;
GO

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
