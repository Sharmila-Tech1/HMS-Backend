-- CLEANUP of procedures from older versions
-- Safe to re-run (CREATE OR ALTER). Conventions + run order: see README.md in this folder.
USE HIMS_DEV;
GO

-- Stand-ins from older versions that the backend no longer calls.
DROP PROCEDURE IF EXISTS dbo.sp_CreatePatientProfile, dbo.sp_Doctor_CreateProfile;
GO
