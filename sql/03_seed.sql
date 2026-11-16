-- LOCAL DEV ONLY. Fake demo data. Safe to re-run (inserts only what is missing).
-- Logins (bcrypt, 10 rounds):
--   superadmin / SuperAdmin@123    admin / Admin@123       drjohn / Doctor@123
--   pharmacist1 / Pharmacist@123   eleanor / Patient@123
USE HIMS_DEV;
GO

INSERT INTO dbo.roles (role_name)
SELECT v.role_name FROM (VALUES (N'SuperAdmin'), (N'Admin'), (N'Doctor'), (N'Pharmacist'), (N'Patient')) v(role_name)
WHERE NOT EXISTS (SELECT 1 FROM dbo.roles r WHERE r.role_name = v.role_name);
GO

INSERT INTO dbo.users (username, email, password_hash)
SELECT v.username, v.email, v.password_hash
FROM (VALUES
  (N'superadmin',  N'superadmin@caresphere.local',  N'$2a$10$iUcvrHEBep.DtFe6qBGt1O2YsKueOpNcoCMhbfb.mLaxNJzoha6b.'),
  (N'admin',       N'admin@caresphere.local',       N'$2a$10$I5U8kJutU3hwdT.apXGzheNBGTY5VheUa4qnNEGKLxDkP3j0SA5OC'),
  (N'drjohn',      N'drjohn@caresphere.local',      N'$2a$10$DsX8JSlrdljI7moyEDdF/.GbD2rjRx7lGiL3fmKqrwrTAxVzZEjZ.'),
  (N'pharmacist1', N'pharmacist1@caresphere.local', N'$2a$10$0GSOMcYhXYqxs/oS3nPWC.GgiErHxWmDeFKruzOzudE9VEq6FWYT6'),
  (N'eleanor',     N'eleanor@caresphere.local',     N'$2a$10$f7NOQLKDLc42zbPKvY2UF.9EMC0NTj/.Ve.3PdoRST55mgkgZHaje')
) v(username, email, password_hash)
WHERE NOT EXISTS (SELECT 1 FROM dbo.users u WHERE u.username = v.username);
GO

INSERT INTO dbo.user_roles (user_id, role_id)
SELECT u.id, r.id
FROM (VALUES (N'superadmin', N'SuperAdmin'), (N'admin', N'Admin'), (N'drjohn', N'Doctor'),
             (N'pharmacist1', N'Pharmacist'), (N'eleanor', N'Patient')) v(username, role_name)
JOIN dbo.users u ON u.username = v.username
JOIN dbo.roles r ON r.role_name = v.role_name
WHERE NOT EXISTS (SELECT 1 FROM dbo.user_roles ur WHERE ur.user_id = u.id AND ur.role_id = r.id);
GO

DECLARE @SuperAdminId INT = (SELECT id FROM dbo.users WHERE username = N'superadmin');

INSERT INTO dbo.super_admin_profiles (user_id, first_name, last_name, phone, email)
SELECT u.id, N'Sam', N'Root', N'9000000001', u.email FROM dbo.users u
WHERE u.username = N'superadmin' AND NOT EXISTS (SELECT 1 FROM dbo.super_admin_profiles p WHERE p.user_id = u.id);

INSERT INTO dbo.admin_profiles (user_id, first_name, last_name, phone, email)
SELECT u.id, N'Asha', N'Admin', N'9000000002', u.email FROM dbo.users u
WHERE u.username = N'admin' AND NOT EXISTS (SELECT 1 FROM dbo.admin_profiles p WHERE p.user_id = u.id);

INSERT INTO dbo.Doctors (user_id, first_name, last_name, gender, phone, email, qualification_degree, department_name,
                         years_of_experience, consultation_fee, available_days, shift_time, opd_cabin, duty_status,
                         registration_number, created_by)
SELECT u.id, N'John', N'Mathew', N'Male', N'9000000003', u.email, N'MBBS, MD', N'Cardiology',
       12, 500.00, N'Mon,Tue,Wed,Thu,Fri', N'09:00-14:00', N'OPD-101', N'On Duty', N'TSMC-12345', @SuperAdminId
FROM dbo.users u
WHERE u.username = N'drjohn' AND NOT EXISTS (SELECT 1 FROM dbo.Doctors d WHERE d.user_id = u.id);

INSERT INTO dbo.Pharmacists (user_id, first_name, last_name, phone, shift_start_time, shift_end_time, created_by)
SELECT u.id, N'Priya', N'Sharma', N'9000000004', '08:00', '16:00', @SuperAdminId
FROM dbo.users u
WHERE u.username = N'pharmacist1' AND NOT EXISTS (SELECT 1 FROM dbo.Pharmacists p WHERE p.user_id = u.id);

INSERT INTO dbo.Patients (user_id, patient_mrn, first_name, last_name, date_of_birth, gender, phone, email, address,
                          blood_group, height, weight, allergies, relative_name, relative_relationship, relative_phone)
SELECT u.id, N'PAT' + RIGHT(N'000000' + CAST(u.id AS NVARCHAR(10)), 6), N'Eleanor', N'Rigby', '1990-05-20', N'Female',
       N'9000000005', u.email, N'12 Test Street, Hyderabad', N'O+', 165.0, 58.0, N'None known',
       N'Martha Rigby', N'Mother', N'9000000006'
FROM dbo.users u
WHERE u.username = N'eleanor' AND NOT EXISTS (SELECT 1 FROM dbo.Patients p WHERE p.user_id = u.id);
GO

-- Dr John: Mon-Fri 09:00-14:00, 15-minute slots.
INSERT INTO dbo.DoctorAvailability (doctor_id, day_of_week, start_time, end_time, slot_minutes, consultation_fee, created_by)
SELECT d.id, v.day_of_week, '09:00', '14:00', 15, 500.00, (SELECT id FROM dbo.users WHERE username = N'superadmin')
FROM dbo.Doctors d
JOIN dbo.users u ON u.id = d.user_id AND u.username = N'drjohn'
CROSS JOIN (VALUES (N'Monday'), (N'Tuesday'), (N'Wednesday'), (N'Thursday'), (N'Friday')) v(day_of_week)
WHERE NOT EXISTS (SELECT 1 FROM dbo.DoctorAvailability a WHERE a.doctor_id = d.id AND a.day_of_week = v.day_of_week);
GO

-- One upcoming appointment for Eleanor with Dr John (7 days from first seed, 10:00).
INSERT INTO dbo.Appointments (patient_id, doctor_id, appointment_datetime, status, reason, created_by)
SELECT p.id, d.id, DATEADD(HOUR, 10, CAST(DATEADD(DAY, 7, CAST(GETDATE() AS DATE)) AS DATETIME2(0))),
       N'Scheduled', N'Routine cardiac check-up', p.user_id
FROM dbo.Patients p
JOIN dbo.users pu ON pu.id = p.user_id AND pu.username = N'eleanor'
CROSS JOIN dbo.Doctors d
JOIN dbo.users du ON du.id = d.user_id AND du.username = N'drjohn'
WHERE NOT EXISTS (SELECT 1 FROM dbo.Appointments a WHERE a.patient_id = p.id);
GO

PRINT 'Seed complete.';
GO
