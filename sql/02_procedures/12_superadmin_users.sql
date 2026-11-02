-- SUPERADMIN USER MANAGEMENT
-- Safe to re-run (CREATE OR ALTER). Conventions + run order: see README.md in this folder.
USE HIMS_DEV;
GO

CREATE OR ALTER PROCEDURE dbo.sp_SuperAdmin_GetUsers
    @LoggedInUserId INT, @RoleName NVARCHAR(50) = NULL, @IsActive BIT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can list users.', 16, 1); RETURN; END

    SELECT u.id AS UserId, u.username AS Username, u.email AS Email, r.role_name AS RoleName,
           u.is_active AS IsActive, u.is_locked AS IsLocked, u.created_at AS CreatedAt
    FROM dbo.users u
    LEFT JOIN dbo.user_roles ur ON ur.user_id = u.id AND ur.is_active = 1
    LEFT JOIN dbo.roles r ON r.id = ur.role_id
    WHERE (@RoleName IS NULL OR r.role_name = @RoleName)
      AND (@IsActive IS NULL OR u.is_active = @IsActive)
    ORDER BY u.id DESC;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_SuperAdmin_GetUserById
    @LoggedInUserId INT, @UserId INT
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can view users.', 16, 1); RETURN; END

    SELECT u.id AS UserId, u.username AS Username, u.email AS Email, r.role_name AS RoleName,
           u.is_active AS IsActive, u.is_locked AS IsLocked, u.created_at AS CreatedAt
    FROM dbo.users u
    LEFT JOIN dbo.user_roles ur ON ur.user_id = u.id AND ur.is_active = 1
    LEFT JOIN dbo.roles r ON r.id = ur.role_id
    WHERE u.id = @UserId;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_SuperAdmin_UpdateUser
    @LoggedInUserId INT, @UserId INT, @Username NVARCHAR(50), @Email NVARCHAR(150)
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can update users.', 16, 1); RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.users WHERE id = @UserId)
    BEGIN SELECT 404 AS StatusCode, N'User not found.' AS Message; RETURN; END
    IF EXISTS (SELECT 1 FROM dbo.users WHERE id <> @UserId AND (username = @Username OR email = LOWER(@Email)))
    BEGIN SELECT 409 AS StatusCode, N'Username or email already exists.' AS Message; RETURN; END

    UPDATE dbo.users SET username = @Username, email = LOWER(@Email), updated_at = SYSDATETIME() WHERE id = @UserId;
    SELECT 200 AS StatusCode, N'User updated successfully.' AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_SuperAdmin_SetUserActive
    @LoggedInUserId INT, @UserId INT, @IsActive BIT
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can activate or deactivate users.', 16, 1); RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.users WHERE id = @UserId)
    BEGIN SELECT 404 AS StatusCode, N'User not found.' AS Message; RETURN; END
    IF @UserId = @LoggedInUserId AND @IsActive = 0
    BEGIN SELECT 400 AS StatusCode, N'You cannot deactivate your own account.' AS Message; RETURN; END

    UPDATE dbo.users SET is_active = @IsActive, updated_at = SYSDATETIME() WHERE id = @UserId;
    SELECT 200 AS StatusCode,
           CASE WHEN @IsActive = 1 THEN N'User activated successfully.' ELSE N'User deactivated successfully.' END AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_SuperAdmin_SetUserLock
    @LoggedInUserId INT, @UserId INT, @IsLocked BIT
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can lock or unlock users.', 16, 1); RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.users WHERE id = @UserId)
    BEGIN SELECT 404 AS StatusCode, N'User not found.' AS Message; RETURN; END
    IF @UserId = @LoggedInUserId AND @IsLocked = 1
    BEGIN SELECT 400 AS StatusCode, N'You cannot lock your own account.' AS Message; RETURN; END

    UPDATE dbo.users SET is_locked = @IsLocked, updated_at = SYSDATETIME() WHERE id = @UserId;
    SELECT 200 AS StatusCode,
           CASE WHEN @IsLocked = 1 THEN N'User locked successfully.' ELSE N'User unlocked successfully.' END AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_SuperAdmin_ResetPassword
    @LoggedInUserId INT, @UserId INT, @PasswordHash NVARCHAR(255)
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can reset passwords.', 16, 1); RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.users WHERE id = @UserId)
    BEGIN SELECT 404 AS StatusCode, N'User not found.' AS Message; RETURN; END

    UPDATE dbo.users SET password_hash = @PasswordHash, updated_at = SYSDATETIME() WHERE id = @UserId;
    SELECT 200 AS StatusCode, N'Password reset successfully.' AS Message;
END
GO

-- Hard delete: the user and everything hanging off them (no cascades in the schema).
CREATE OR ALTER PROCEDURE dbo.sp_SuperAdmin_DeleteUser
    @LoggedInUserId INT, @UserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF dbo.fn_UserHasRole(@LoggedInUserId, N'SuperAdmin') = 0
    BEGIN RAISERROR('Only a SuperAdmin can delete users.', 16, 1); RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.users WHERE id = @UserId)
    BEGIN SELECT 404 AS StatusCode, N'User not found.' AS Message; RETURN; END
    IF @UserId = @LoggedInUserId
    BEGIN SELECT 400 AS StatusCode, N'You cannot delete your own account.' AS Message; RETURN; END

    DECLARE @PatientIds TABLE (id INT PRIMARY KEY);
    DECLARE @DoctorIds  TABLE (id INT PRIMARY KEY);
    INSERT INTO @PatientIds SELECT id FROM dbo.Patients WHERE user_id = @UserId;
    INSERT INTO @DoctorIds  SELECT id FROM dbo.Doctors  WHERE user_id = @UserId;

    BEGIN TRAN;
        DELETE FROM dbo.Appointments
            WHERE patient_id IN (SELECT id FROM @PatientIds) OR doctor_id IN (SELECT id FROM @DoctorIds);
        DELETE FROM dbo.PatientDocuments   WHERE patient_id IN (SELECT id FROM @PatientIds);
        DELETE FROM dbo.DoctorAvailability WHERE doctor_id  IN (SELECT id FROM @DoctorIds);
        DELETE FROM dbo.Patients             WHERE user_id = @UserId;
        DELETE FROM dbo.Doctors              WHERE user_id = @UserId;
        DELETE FROM dbo.Pharmacists          WHERE user_id = @UserId;
        DELETE FROM dbo.admin_profiles       WHERE user_id = @UserId;
        DELETE FROM dbo.super_admin_profiles WHERE user_id = @UserId;
        DELETE FROM dbo.user_roles           WHERE user_id = @UserId;
        DELETE FROM dbo.users                WHERE id = @UserId;
    COMMIT;

    SELECT 200 AS StatusCode, N'User deleted successfully.' AS Message;
END
GO
