# Stored procedures, one file per module

Run by the `db-init` service in name order. Every file starts with `USE HIMS_DEV; GO` and uses
`CREATE OR ALTER`, so each one can be re-run on its own.

| File | Backend module(s) | Contains |
|---|---|---|
| `00_helpers.sql` | all | `fn_UserHasRole`, `fn_DayOrder` (run first) |
| `01_views.sql` | doctors, patients, pharmacists, appointments | `vw_Doctors`, `vw_Patients`, `vw_Pharmacists`, `vw_Appointments` |
| `02_accounts.sql` | accounts, auth | create Patient/Doctor/Pharmacist/Admin account, `sp_Get*ForLogin` |
| `03_superadmin_profile.sql` | superadmin-profile | SuperAdmin profile create/get/update |
| `04_admin_profile.sql` | admin-profile | Admin profile + `sp_AdminView*` |
| `05_doctors.sql` | doctor-registration, doctor-profiles | register, list, get, update, delete, own profile |
| `06_doctor_availability.sql` | doctor-availability | availability slots CRUD |
| `07_pharmacists.sql` | pharmacist-profile | pharmacist profile + `sp_SuperAdmin_*Pharmacist*` |
| `08_patients.sql` | patient-registration, patient-profile | `sp_RegisterPatient`, get/update profile |
| `09_appointments.sql` | patient-appointments, superadmin-appointments | book, list, cancel, reschedule, status |
| `10_appointments_landing_page.sql` | (public booking) | `sp_BookAppointmentFromLandingPage` (DB team's own, unchanged) |
| `11_patient_documents.sql` | patient-documents | add / list / get document |
| `12_superadmin_users.sql` | superadmin-users | list, get, update, activate, lock, reset password, delete |
| `99_cleanup.sql` | - | drops procedures from older versions |

Conventions the backend (`src/utils/sp.js`) relies on:
- failure -> a row `SELECT <status >= 400> AS StatusCode, '<msg>' AS Message`
- denied  -> `RAISERROR('Only ...', 16, 1)` (error 50000; "Only ..." becomes HTTP 403)

New module? Add `NN_name.sql` here; no other file needs to change.
