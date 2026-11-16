-- VIEWS shared by several modules (vw_Doctors / Patients / Pharmacists / Appointments)
-- Safe to re-run (CREATE OR ALTER). Conventions + run order: see README.md in this folder.
USE HIMS_DEV;
GO

CREATE OR ALTER VIEW dbo.vw_Doctors
AS
SELECT d.id AS DoctorId, d.user_id AS UserId, u.username AS Username,
       d.first_name AS FirstName, d.last_name AS LastName,
       TRIM(CONCAT(d.first_name, N' ', d.last_name)) AS DoctorName,
       d.gender AS Gender, d.phone AS Phone, d.email AS Email,
       d.qualification_degree AS QualificationDegree, d.department_name AS Specialization,
       d.years_of_experience AS YearsOfExperience, d.consultation_fee AS ConsultationFee,
       d.available_days AS AvailableDays, d.shift_time AS ShiftTime, d.opd_cabin AS OpdCabin,
       d.duty_status AS DutyStatus, d.registration_number AS RegistrationNumber,
       d.is_active AS IsActive, d.created_at AS CreatedAt
FROM dbo.Doctors d
LEFT JOIN dbo.users u ON u.id = d.user_id;
GO

CREATE OR ALTER VIEW dbo.vw_Patients
AS
SELECT p.id AS PatientId, p.user_id AS UserId, u.username AS Username, p.patient_mrn AS PatientMRN,
       p.first_name AS FirstName, p.last_name AS LastName,
       TRIM(CONCAT(p.first_name, N' ', p.last_name)) AS FullName,
       p.date_of_birth AS DateOfBirth, p.gender AS Gender, p.phone AS Phone, p.email AS Email,
       p.address AS Address, p.blood_group AS BloodGroup, p.height AS Height, p.weight AS Weight,
       p.allergies AS Allergies, p.relative_name AS RelativeName,
       p.relative_relationship AS RelativeRelationship, p.relative_phone AS RelativePhone,
       CAST(CASE WHEN p.user_id IS NULL THEN 1 ELSE 0 END AS BIT) AS IsGuest,
       p.is_active AS IsActive, p.created_at AS CreatedAt
FROM dbo.Patients p
LEFT JOIN dbo.users u ON u.id = p.user_id;
GO

CREATE OR ALTER VIEW dbo.vw_Pharmacists
AS
SELECT ph.id AS PharmacistId, ph.user_id AS UserId, u.username AS Username, u.email AS Email,
       ph.first_name AS FirstName, ph.last_name AS LastName, ph.phone AS Phone,
       ph.shift_start_time AS ShiftStartTime, ph.shift_end_time AS ShiftEndTime,
       u.is_active AS IsActive, ph.created_at AS CreatedAt
FROM dbo.Pharmacists ph
JOIN dbo.users u ON u.id = ph.user_id;
GO

CREATE OR ALTER VIEW dbo.vw_Appointments
AS
SELECT a.id AS AppointmentId,
       a.patient_id AS PatientId, p.user_id AS PatientUserId, p.patient_mrn AS PatientMRN,
       TRIM(CONCAT(p.first_name, N' ', p.last_name)) AS PatientName, p.phone AS PatientPhone,
       a.doctor_id AS DoctorId, TRIM(CONCAT(d.first_name, N' ', d.last_name)) AS DoctorName,
       d.department_name AS Specialization,
       a.appointment_datetime AS AppointmentDateTime, a.reason AS Reason, a.status AS Status,
       a.created_at AS CreatedAt, a.updated_at AS UpdatedAt
FROM dbo.Appointments a
JOIN dbo.Patients p ON p.id = a.patient_id
JOIN dbo.Doctors d ON d.id = a.doctor_id;
GO
