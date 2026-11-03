-- ACCOUNTS: sp_Create*Account / sp_Get*ForLogin
-- Safe to re-run (CREATE OR ALTER). Conventions + run order: see README.md in this folder.
USE HIMS_DEV;
GO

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
