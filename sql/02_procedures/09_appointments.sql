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

-- Live version from the DB team (18 Nov 2026): Patient (own appointment), Admin and SuperAdmin may reschedule.
-- Stores @NewAppointmentDateTime as received; the availability check reads its date and time as local hospital time.
CREATE OR ALTER PROCEDURE dbo.sp_RescheduleAppointment
(
    @LoggedInUserId BIGINT,
    @AppointmentId BIGINT,
    @NewAppointmentDateTime DATETIME2
)
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRY
        DECLARE
            @PatientId BIGINT, @DoctorId BIGINT, @CurrentStatus VARCHAR(30),
            @AppointmentDate DATE, @AppointmentTime TIME(0), @DayOfWeek VARCHAR(20),
            @LockResource NVARCHAR(255), @LockResult INT, @IsAdmin BIT = 0, @IsPatient BIT = 0;

        -- 1. Allowed: Patient, Admin, SuperAdmin
        IF NOT EXISTS
        (
            SELECT 1 FROM dbo.Users u
            INNER JOIN dbo.User_Roles ur ON ur.user_id = u.id
            INNER JOIN dbo.Roles r ON r.id = ur.role_id
            WHERE u.id = @LoggedInUserId AND u.is_active = 1 AND ur.is_active = 1 AND r.is_active = 1
              AND r.role_name IN ('Patient', 'Admin', 'SuperAdmin')
        )
        BEGIN
            SELECT 403 AS StatusCode, 'Access Denied: Patient, Admin or SuperAdmin authorization required.' AS Message;
            RETURN;
        END;

        -- 2. Identify Admin / SuperAdmin / Patient
        IF EXISTS (SELECT 1 FROM dbo.User_Roles ur INNER JOIN dbo.Roles r ON r.id = ur.role_id
                   WHERE ur.user_id = @LoggedInUserId AND ur.is_active = 1 AND r.is_active = 1 AND r.role_name IN ('Admin', 'SuperAdmin'))
            SET @IsAdmin = 1;
        IF EXISTS (SELECT 1 FROM dbo.User_Roles ur INNER JOIN dbo.Roles r ON r.id = ur.role_id
                   WHERE ur.user_id = @LoggedInUserId AND ur.is_active = 1 AND r.is_active = 1 AND r.role_name = 'Patient')
            SET @IsPatient = 1;

        -- 3. Validate Appointment ID
        IF @AppointmentId IS NULL OR @AppointmentId <= 0
        BEGIN
            SELECT 400 AS StatusCode, 'A valid AppointmentId is required.' AS Message;
            RETURN;
        END;

        -- 4. Validate New Appointment Date and Time
        IF @NewAppointmentDateTime IS NULL OR @NewAppointmentDateTime <= SYSDATETIME()
        BEGIN
            SELECT 400 AS StatusCode, 'New appointment date and time must be in the future.' AS Message;
            RETURN;
        END;
        IF DATEPART(SECOND, @NewAppointmentDateTime) <> 0 OR DATEPART(NANOSECOND, @NewAppointmentDateTime) <> 0
        BEGIN
            SELECT 400 AS StatusCode, 'Appointment time must be in exact minutes.' AS Message;
            RETURN;
        END;
        SET @AppointmentDate = CAST(@NewAppointmentDateTime AS DATE);
        SET @AppointmentTime = CAST(@NewAppointmentDateTime AS TIME(0));

        -- 5. Begin Transaction and Load Appointment
        BEGIN TRANSACTION;
        SELECT @PatientId = patient_id, @DoctorId = doctor_id, @CurrentStatus = status
        FROM dbo.Appointments WITH (UPDLOCK, HOLDLOCK)
        WHERE id = @AppointmentId;
        IF @PatientId IS NULL
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT 404 AS StatusCode, 'Appointment not found.' AS Message;
            RETURN;
        END;

        -- 6. Admin and SuperAdmin can update any appointment; a Patient only their own.
        IF @IsAdmin = 0 AND @IsPatient = 1
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM dbo.Patients p WHERE p.id = @PatientId AND p.user_id = @LoggedInUserId)
            BEGIN
                ROLLBACK TRANSACTION;
                SELECT 403 AS StatusCode, 'Access Denied: You can only reschedule your own appointments.' AS Message;
                RETURN;
            END;
        END;

        -- 7. Validate Current Appointment Status
        IF @CurrentStatus IN ('Completed', 'Cancelled', 'NoShow')
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT 400 AS StatusCode, 'This appointment cannot be rescheduled.' AS Message;
            RETURN;
        END;

        -- 8. Calculate Weekday
        SET @DayOfWeek =
            CASE DATEDIFF(DAY, '19000101', @AppointmentDate) % 7
                WHEN 0 THEN 'Monday' WHEN 1 THEN 'Tuesday' WHEN 2 THEN 'Wednesday' WHEN 3 THEN 'Thursday'
                WHEN 4 THEN 'Friday' WHEN 5 THEN 'Saturday' WHEN 6 THEN 'Sunday'
            END;

        -- 9. Acquire Doctor Slot Lock
        SET @LockResource = N'DoctorAppointment_' + CAST(@DoctorId AS NVARCHAR(20)) + N'_'
            + CONVERT(CHAR(8), @AppointmentDate, 112) + N'_' + REPLACE(CONVERT(CHAR(8), @AppointmentTime, 108), ':', '');
        EXEC @LockResult = sys.sp_getapplock @Resource = @LockResource, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 10000;
        IF @LockResult < 0
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT 409 AS StatusCode, 'Unable to reserve the selected appointment slot. Please try again.' AS Message;
            RETURN;
        END;

        -- 10. Validate Doctor Availability
        IF NOT EXISTS
        (
            SELECT 1 FROM dbo.DoctorAvailability da
            WHERE da.DoctorId = @DoctorId AND da.DayOfWeek = @DayOfWeek AND da.IsActive = 1 AND da.SlotMinutes > 0
              AND @AppointmentDate >= da.EffectiveFromDate
              AND (da.EffectiveToDate IS NULL OR @AppointmentDate <= da.EffectiveToDate)
              AND @AppointmentTime >= da.StartTime
              AND DATEADD(MINUTE, da.SlotMinutes, @AppointmentTime) <= da.EndTime
              AND DATEDIFF(MINUTE, da.StartTime, @AppointmentTime) % da.SlotMinutes = 0
        )
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT 409 AS StatusCode, 'Doctor is not available for the selected date and time slot.' AS Message;
            RETURN;
        END;

        -- 11. Doctor Conflict Check
        IF EXISTS (SELECT 1 FROM dbo.Appointments WHERE doctor_id = @DoctorId AND appointment_datetime = @NewAppointmentDateTime
                   AND id <> @AppointmentId AND status IN ('Scheduled', 'Booked', 'In Consultation', 'Rescheduled'))
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT 409 AS StatusCode, 'Doctor is already booked for this time.' AS Message;
            RETURN;
        END;

        -- 12. Patient Conflict Check
        IF EXISTS (SELECT 1 FROM dbo.Appointments WHERE patient_id = @PatientId AND appointment_datetime = @NewAppointmentDateTime
                   AND id <> @AppointmentId AND status IN ('Scheduled', 'Booked', 'In Consultation', 'Rescheduled'))
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT 409 AS StatusCode, 'Patient already has an appointment at this time.' AS Message;
            RETURN;
        END;

        -- 13. Update Appointment
        UPDATE dbo.Appointments
        SET appointment_datetime = @NewAppointmentDateTime, status = 'Rescheduled', updated_at = SYSDATETIME()
        WHERE id = @AppointmentId;
        COMMIT TRANSACTION;

        -- 14. Return Updated Appointment Details
        SELECT
            200 AS StatusCode, a.id AS AppointmentId, a.appointment_number AS AppointmentNumber,
            a.appointment_type AS AppointmentType, a.booking_source AS BookingSource, a.patient_id AS PatientId,
            CONCAT(p.first_name, CASE WHEN p.last_name IS NULL OR LTRIM(RTRIM(p.last_name)) = '' THEN '' ELSE ' ' + p.last_name END) AS PatientName,
            p.patient_mrn AS PatientMRN, a.doctor_id AS DoctorId,
            CONCAT(d.firstName, CASE WHEN d.lastName IS NULL OR LTRIM(RTRIM(d.lastName)) = '' THEN '' ELSE ' ' + d.lastName END) AS DoctorName,
            d.department_id AS DepartmentId, dep.department_name AS DepartmentName,
            a.appointment_datetime AS AppointmentDateTime, a.status AS Status, a.reason AS Reason, a.created_at AS CreatedAt,
            'Appointment rescheduled successfully.' AS Message
        FROM dbo.Appointments a
        INNER JOIN dbo.Patients p ON p.id = a.patient_id
        INNER JOIN dbo.Doctors d ON d.doctorId = a.doctor_id
        LEFT JOIN dbo.Departments dep ON dep.id = d.department_id
        WHERE a.id = @AppointmentId;
    END TRY
    BEGIN CATCH
        IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
        SELECT 500 AS StatusCode, ERROR_MESSAGE() AS Message;
    END CATCH;
END;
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
