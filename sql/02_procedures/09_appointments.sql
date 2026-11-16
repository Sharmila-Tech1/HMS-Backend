-- APPOINTMENTS (status: Scheduled, Rescheduled, Completed, Cancelled, NoShow)
-- Safe to re-run (CREATE OR ALTER). Conventions + run order: see README.md in this folder.
USE HIMS_DEV;
GO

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

-- Doctor's own appointments. Dates optional (NULL = no limit); @ToDate inclusive. Soonest first so a day reads as a schedule.
CREATE OR ALTER PROCEDURE dbo.sp_Doctor_GetAppointments
    @UserId INT, @FromDate DATE = NULL, @ToDate DATE = NULL, @Status NVARCHAR(20) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@UserId, N'Doctor') = 0
    BEGIN RAISERROR('Only a Doctor can view their appointments.', 16, 1); RETURN; END

    SELECT v.* FROM dbo.vw_Appointments v
    JOIN dbo.Doctors d ON d.id = v.DoctorId
    WHERE d.user_id = @UserId
      AND (@FromDate IS NULL OR v.AppointmentDateTime >= @FromDate)
      AND (@ToDate IS NULL OR v.AppointmentDateTime < DATEADD(DAY, 1, CAST(@ToDate AS DATETIME2(0))))
      AND (@Status IS NULL OR v.Status = @Status)
    ORDER BY v.AppointmentDateTime ASC;
END
GO
