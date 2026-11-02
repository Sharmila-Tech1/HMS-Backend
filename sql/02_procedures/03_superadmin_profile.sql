-- SUPERADMIN PROFILE
-- Safe to re-run (CREATE OR ALTER). Conventions + run order: see README.md in this folder.
USE HIMS_DEV;
GO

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
