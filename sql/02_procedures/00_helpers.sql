-- HELPER FUNCTIONS (used by every module)
-- Safe to re-run (CREATE OR ALTER). Conventions + run order: see README.md in this folder.
USE HIMS_DEV;
GO

CREATE OR ALTER FUNCTION dbo.fn_UserHasRole (@UserId INT, @RoleName NVARCHAR(50))
RETURNS BIT
AS
BEGIN
    RETURN CAST(CASE WHEN EXISTS (
        SELECT 1
        FROM dbo.user_roles ur
        JOIN dbo.roles r ON r.id = ur.role_id
        WHERE ur.user_id = @UserId AND ur.is_active = 1
          AND r.is_active = 1 AND r.role_name = @RoleName
    ) THEN 1 ELSE 0 END AS BIT);
END
GO

-- Monday = 1 ... Sunday = 7, for ORDER BY.
CREATE OR ALTER FUNCTION dbo.fn_DayOrder (@Day NVARCHAR(10))
RETURNS INT
AS
BEGIN
    RETURN CHARINDEX(LEFT(@Day, 3) + N',', N'Mon,Tue,Wed,Thu,Fri,Sat,Sun,') / 4 + 1;
END
GO
