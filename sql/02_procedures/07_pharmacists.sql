-- PHARMACISTS
-- Safe to re-run (CREATE OR ALTER). Conventions + run order: see README.md in this folder.
USE HIMS_DEV;
GO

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
