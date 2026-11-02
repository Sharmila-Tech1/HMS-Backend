-- DOCTOR AVAILABILITY (dbo.DoctorAvailability)
-- Safe to re-run (CREATE OR ALTER). Conventions + run order: see README.md in this folder.
USE HIMS_DEV;
GO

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
