-- PATIENT DOCUMENTS
-- Safe to re-run (CREATE OR ALTER). Conventions + run order: see README.md in this folder.
USE HIMS_DEV;
GO

CREATE OR ALTER PROCEDURE dbo.sp_AddPatientDocument
    @UserId INT, @DocumentName NVARCHAR(200), @DocumentSource NVARCHAR(20), @DocumentType NVARCHAR(20),
    @FileName NVARCHAR(255), @FilePath NVARCHAR(500), @FileType NVARCHAR(100) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @PatientId INT = (SELECT id FROM dbo.Patients WHERE user_id = @UserId AND is_active = 1);
    IF @PatientId IS NULL
    BEGIN SELECT 404 AS StatusCode, N'Patient profile not found.' AS Message; RETURN; END
    IF @DocumentSource NOT IN (N'Present', N'Past')
    BEGIN SELECT 400 AS StatusCode, N'Document source must be Present or Past.' AS Message; RETURN; END
    IF @DocumentType NOT IN (N'Clinical', N'Surgical', N'Prescription', N'Report')
    BEGIN SELECT 400 AS StatusCode, N'Document type must be Clinical, Surgical, Prescription or Report.' AS Message; RETURN; END

    INSERT INTO dbo.PatientDocuments (patient_id, document_name, document_source, document_type, file_name, file_path, file_type)
    VALUES (@PatientId, @DocumentName, @DocumentSource, @DocumentType, @FileName, @FilePath, @FileType);

    SELECT 201 AS StatusCode, SCOPE_IDENTITY() AS DocumentId, N'Document uploaded successfully.' AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_GetPatientDocuments @UserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT 200 AS StatusCode, d.id AS DocumentId, d.document_name AS DocumentName,
           d.document_source AS DocumentSource, d.document_type AS DocumentType, d.file_name AS FileName,
           d.file_path AS FilePath, d.file_type AS FileType, d.uploaded_at AS UploadedAt
    FROM dbo.PatientDocuments d
    JOIN dbo.Patients p ON p.id = d.patient_id
    WHERE p.user_id = @UserId
    ORDER BY d.uploaded_at DESC, d.id DESC;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_GetPatientDocumentById @UserId INT, @DocumentId INT
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.PatientDocuments d JOIN dbo.Patients p ON p.id = d.patient_id
                   WHERE d.id = @DocumentId AND p.user_id = @UserId)
    BEGIN SELECT 404 AS StatusCode, N'Document not found.' AS Message; RETURN; END

    SELECT 200 AS StatusCode, d.id AS DocumentId, d.document_name AS DocumentName,
           d.document_source AS DocumentSource, d.document_type AS DocumentType, d.file_name AS FileName,
           d.file_path AS FilePath, d.file_type AS FileType, d.uploaded_at AS UploadedAt
    FROM dbo.PatientDocuments d
    JOIN dbo.Patients p ON p.id = d.patient_id
    WHERE d.id = @DocumentId AND p.user_id = @UserId;
END
GO
