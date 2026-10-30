-- LOCAL DEV ONLY. Creates an empty HIMS_DEV database. Safe to re-run.
-- Never run this against the shared HIMS server.
IF DB_ID(N'HIMS_DEV') IS NULL
BEGIN
    CREATE DATABASE HIMS_DEV;
    PRINT 'Created database HIMS_DEV';
END
ELSE PRINT 'Database HIMS_DEV already exists';
GO
