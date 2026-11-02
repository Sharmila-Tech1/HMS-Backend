-- PATIENTS: registration + own profile
-- Safe to re-run (CREATE OR ALTER). Conventions + run order: see README.md in this folder.
USE HIMS_DEV;
GO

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
