-- APPOINTMENTS: public landing-page booking (DB team's own procedure, unchanged)
-- Safe to re-run (CREATE OR ALTER). Conventions + run order: see README.md in this folder.
USE HIMS_DEV;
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
