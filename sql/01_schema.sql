-- LOCAL DEV ONLY. Tables for everything the backend calls.
-- Table names follow the DB team's real procedures (sp_BookAppointmentFromLandingPage uses
-- dbo.Doctors / dbo.Patients / dbo.Appointments); users / roles / user_roles are queried directly by the API.
-- Safe to re-run (each table is created only if missing).
-- Upgrading an older local DB (doctor_profiles / patient_profiles ...)? Run: docker compose down -v
USE HIMS_DEV;
GO

-- ============ ACCOUNTS ============
IF OBJECT_ID(N'dbo.roles', N'U') IS NULL
CREATE TABLE dbo.roles (
    id         INT IDENTITY(1,1) PRIMARY KEY,
    role_name  NVARCHAR(50) NOT NULL UNIQUE,
    is_active  BIT NOT NULL DEFAULT 1
);
GO

IF OBJECT_ID(N'dbo.users', N'U') IS NULL
CREATE TABLE dbo.users (
    id             INT IDENTITY(1,1) PRIMARY KEY,
    username       NVARCHAR(50)  NOT NULL UNIQUE,
    email          NVARCHAR(150) NOT NULL UNIQUE,
    password_hash  NVARCHAR(255) NOT NULL,          -- bcrypt hash (plain text is auto-hashed by the API job)
    is_active      BIT NOT NULL DEFAULT 1,
    is_locked      BIT NOT NULL DEFAULT 0,
    created_by     INT NULL,
    created_at     DATETIME2(0) NOT NULL DEFAULT SYSDATETIME(),
    updated_at     DATETIME2(0) NULL
);
GO

IF OBJECT_ID(N'dbo.user_roles', N'U') IS NULL
CREATE TABLE dbo.user_roles (
    id         INT IDENTITY(1,1) PRIMARY KEY,
    user_id    INT NOT NULL REFERENCES dbo.users(id),
    role_id    INT NOT NULL REFERENCES dbo.roles(id),
    is_active  BIT NOT NULL DEFAULT 1,
    CONSTRAINT uq_user_roles UNIQUE (user_id, role_id)
);
GO

-- ============ STAFF PROFILES ============
IF OBJECT_ID(N'dbo.super_admin_profiles', N'U') IS NULL
CREATE TABLE dbo.super_admin_profiles (
    profile_id   INT IDENTITY(1,1) PRIMARY KEY,
    user_id      INT NOT NULL UNIQUE REFERENCES dbo.users(id),
    first_name   NVARCHAR(100) NOT NULL,
    last_name    NVARCHAR(100) NULL,
    phone        NVARCHAR(20)  NOT NULL,
    email        NVARCHAR(150) NULL,
    designation  NVARCHAR(100) NOT NULL DEFAULT N'System Administrator'
);
GO

IF OBJECT_ID(N'dbo.admin_profiles', N'U') IS NULL
CREATE TABLE dbo.admin_profiles (
    profile_id   INT IDENTITY(1,1) PRIMARY KEY,
    user_id      INT NOT NULL UNIQUE REFERENCES dbo.users(id),
    first_name   NVARCHAR(100) NOT NULL,
    last_name    NVARCHAR(100) NULL,
    phone        NVARCHAR(20)  NOT NULL,
    email        NVARCHAR(150) NULL,
    designation  NVARCHAR(100) NOT NULL DEFAULT N'Administrator',
    department   NVARCHAR(100) NOT NULL DEFAULT N'General'
);
GO

IF OBJECT_ID(N'dbo.Doctors', N'U') IS NULL
CREATE TABLE dbo.Doctors (
    id                    INT IDENTITY(1,1) PRIMARY KEY,
    user_id               INT NULL UNIQUE REFERENCES dbo.users(id),
    first_name            NVARCHAR(50)  NOT NULL,
    last_name             NVARCHAR(50)  NULL,
    gender                NVARCHAR(10)  NULL CHECK (gender IN (N'Male', N'Female', N'Other')),
    phone                 NVARCHAR(20)  NOT NULL,
    email                 NVARCHAR(150) NULL,
    qualification_degree  NVARCHAR(255) NULL,
    department_name        NVARCHAR(100) NULL,
    years_of_experience   INT NULL CHECK (years_of_experience BETWEEN 0 AND 70),
    consultation_fee      DECIMAL(10,2) NULL CHECK (consultation_fee >= 0),
    available_days        NVARCHAR(50)  NULL,       -- "Mon,Tue,Wed"
    shift_time            NVARCHAR(20)  NULL,       -- "09:00-14:00"
    opd_cabin             NVARCHAR(50)  NULL,
    duty_status           NVARCHAR(30)  NULL,
    registration_number   NVARCHAR(50)  NULL,
    is_active             BIT NOT NULL DEFAULT 1,
    created_by            INT NULL,
    created_at            DATETIME2(0) NOT NULL DEFAULT SYSDATETIME(),
    updated_at            DATETIME2(0) NULL
);
GO

IF OBJECT_ID(N'dbo.DoctorAvailability', N'U') IS NULL
CREATE TABLE dbo.DoctorAvailability (
    id                INT IDENTITY(1,1) PRIMARY KEY,
    doctor_id         INT NOT NULL REFERENCES dbo.Doctors(id),
    day_of_week       NVARCHAR(10) NOT NULL CHECK (day_of_week IN
                        (N'Monday', N'Tuesday', N'Wednesday', N'Thursday', N'Friday', N'Saturday', N'Sunday')),
    start_time        TIME(0) NOT NULL,
    end_time          TIME(0) NOT NULL,
    slot_minutes      INT NOT NULL CHECK (slot_minutes BETWEEN 5 AND 240),
    consultation_fee  DECIMAL(10,2) NOT NULL CHECK (consultation_fee >= 0),
    created_by        INT NULL,
    created_at        DATETIME2(0) NOT NULL DEFAULT SYSDATETIME(),
    updated_at        DATETIME2(0) NULL,
    CONSTRAINT ck_doctor_availability_time CHECK (end_time > start_time)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'ix_doctor_availability_doctor')
    CREATE INDEX ix_doctor_availability_doctor ON dbo.DoctorAvailability (doctor_id, day_of_week);
GO

IF OBJECT_ID(N'dbo.Pharmacists', N'U') IS NULL
CREATE TABLE dbo.Pharmacists (
    id                INT IDENTITY(1,1) PRIMARY KEY,
    user_id           INT NOT NULL UNIQUE REFERENCES dbo.users(id),   -- email lives on users
    first_name        NVARCHAR(75) NOT NULL,
    last_name         NVARCHAR(75) NULL,
    phone             NVARCHAR(20) NOT NULL,
    shift_start_time  TIME(0) NULL,
    shift_end_time    TIME(0) NULL,
    is_active         BIT NOT NULL DEFAULT 1,
    created_by        INT NULL,
    updated_by        INT NULL,
    created_at        DATETIME2(0) NOT NULL DEFAULT SYSDATETIME(),
    updated_at        DATETIME2(0) NULL,
    CONSTRAINT ck_pharmacist_shift CHECK (shift_end_time IS NULL OR shift_start_time IS NULL OR shift_end_time > shift_start_time)
);
GO

-- ============ PATIENTS ============
-- user_id NULL = guest patient created by landing-page booking (no login yet).
IF OBJECT_ID(N'dbo.Patients', N'U') IS NULL
CREATE TABLE dbo.Patients (
    id                     INT IDENTITY(1,1) PRIMARY KEY,
    user_id                INT NULL REFERENCES dbo.users(id),
    patient_mrn            NVARCHAR(50)  NOT NULL UNIQUE,
    first_name             NVARCHAR(100) NOT NULL,
    last_name              NVARCHAR(100) NULL,
    date_of_birth          DATE NOT NULL,
    gender                 NVARCHAR(10) NOT NULL CHECK (gender IN (N'Male', N'Female', N'Other')),
    phone                  NVARCHAR(20)  NOT NULL,
    email                  NVARCHAR(150) NULL,
    address                NVARCHAR(500) NULL,
    blood_group            NVARCHAR(5)   NULL CHECK (blood_group IN (N'A+', N'A-', N'B+', N'B-', N'AB+', N'AB-', N'O+', N'O-')),
    height                 DECIMAL(5,1)  NULL,   -- cm
    weight                 DECIMAL(5,1)  NULL,   -- kg
    allergies              NVARCHAR(1000) NULL,
    relative_name          NVARCHAR(100) NULL,
    relative_relationship  NVARCHAR(50)  NULL,
    relative_phone         NVARCHAR(20)  NULL,
    is_active              BIT NOT NULL DEFAULT 1,
    created_at             DATETIME2(0) NOT NULL DEFAULT SYSDATETIME(),
    updated_at             DATETIME2(0) NULL
);
GO
-- One patient record per login (guests have no login, so NULLs are allowed many times).
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'ux_patients_user')
    CREATE UNIQUE INDEX ux_patients_user ON dbo.Patients (user_id) WHERE user_id IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'ix_patients_email')
    CREATE INDEX ix_patients_email ON dbo.Patients (email);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'ix_patients_phone_dob')
    CREATE INDEX ix_patients_phone_dob ON dbo.Patients (phone, date_of_birth);
GO

IF OBJECT_ID(N'dbo.Appointments', N'U') IS NULL
CREATE TABLE dbo.Appointments (
    id                    INT IDENTITY(1,1) PRIMARY KEY,
    patient_id            INT NOT NULL REFERENCES dbo.Patients(id),
    doctor_id             INT NOT NULL REFERENCES dbo.Doctors(id),
    appointment_datetime  DATETIME2(0) NOT NULL,
    reason                NVARCHAR(500) NULL,
    status                NVARCHAR(20) NOT NULL DEFAULT N'Scheduled'
                          CHECK (status IN (N'Scheduled', N'Rescheduled', N'Completed', N'Cancelled', N'NoShow')),
    created_by            INT NULL,
    created_at            DATETIME2(0) NOT NULL DEFAULT SYSDATETIME(),
    updated_at            DATETIME2(0) NULL
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'ix_appointments_doctor_time')
    CREATE INDEX ix_appointments_doctor_time ON dbo.Appointments (doctor_id, appointment_datetime);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'ix_appointments_patient_time')
    CREATE INDEX ix_appointments_patient_time ON dbo.Appointments (patient_id, appointment_datetime);
GO

IF OBJECT_ID(N'dbo.PatientDocuments', N'U') IS NULL
CREATE TABLE dbo.PatientDocuments (
    id               INT IDENTITY(1,1) PRIMARY KEY,
    patient_id       INT NOT NULL REFERENCES dbo.Patients(id),
    document_name    NVARCHAR(200) NOT NULL,
    document_source  NVARCHAR(20)  NOT NULL CHECK (document_source IN (N'Present', N'Past')),
    document_type    NVARCHAR(20)  NOT NULL CHECK (document_type IN (N'Clinical', N'Surgical', N'Prescription', N'Report')),
    file_name        NVARCHAR(255) NOT NULL,
    file_path        NVARCHAR(500) NOT NULL,     -- relative to the API's uploads/ folder
    file_type        NVARCHAR(100) NULL,
    uploaded_at      DATETIME2(0) NOT NULL DEFAULT SYSDATETIME()
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'ix_patient_documents_patient')
    CREATE INDEX ix_patient_documents_patient ON dbo.PatientDocuments (patient_id);
GO
