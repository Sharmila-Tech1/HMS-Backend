# CareSphere HIMS — Backend API

Node.js + Express REST API over the shared **HIMS** SQL Server database.
All data access goes through the database's stored procedures; the backend never
creates, alters or drops tables.

## Setup

```bash
cp .env.example .env     # fill in DB_HOST / DB_INSTANCE / DB_USER / DB_PASSWORD / JWT_SECRET
npm install
npm run check:db         # confirms every stored procedure the code calls exists, with the right parameters
npm run dev              # http://localhost:5000/api/v1
npm test                 # Jest tests (database mocked)
```

Named SQL Server instance (e.g. `DESKTOP-09JSEFU\SQLEXPRESS01`): set `DB_HOST` to the machine's IP
and `DB_INSTANCE=SQLEXPRESS01`. The SQL Server Browser service must be running on that machine.

`sql/` is the local Docker database (run in order by the `db-init` service; every file is safe to re-run):
`00_create_database.sql` → `01_schema.sql` (tables) → `02_procedures.sql` (every procedure the API calls) → `03_seed.sql` (demo logins).
After pulling SQL changes that alter tables, reset the local DB once: `docker compose down -v && docker compose up --build`.
`npm run hash-password -- "Secret123"` prints a bcrypt hash for inserting an account by hand.

## Responses

```json
{ "success": true,  "message": "OK", "data": ... }
{ "success": false, "message": "Reason" }
```
Send `Authorization: Bearer <token>` on every route except logins, patient register, landing-page booking and `/health`.
**Pagination:** every list endpoint (`/superadmin/users`, `/superadmin/patients`, `/admin-profile/patients`, `/admin-profile/doctors`, `/doctor-profiles`, `/superadmin/pharmacists`, `/superadmin/appointments`, `/patient-appointments`, `/patient-documents`) takes optional `?page=1&pageSize=10` (pageSize max 100, default 10) and returns `meta: { total, page, pageSize, totalPages }`. Without them the whole list is returned. Patient, doctor and pharmacist lists are newest first (highest id first). Filters combine with paging, e.g. `/superadmin/users?roleName=Doctor&page=2&pageSize=10`.
`:key` in a URL is a **numeric id or a username** — `/admin-profile/patients/2` and `/admin-profile/patients/eleanor` both work (a username is matched in the procedure's list, so it needs the procedure to return a `Username` column).

## Endpoints (`/api/v1`)

| Method | Path | Token | Stored procedure |
|---|---|---|---|
| POST | `/auth/superadmin-login` | — | users / user_roles / roles |
| POST | `/auth/admin-login` | — | users / user_roles / roles |
| POST | `/patient-auth/register` | — or SuperAdmin / Admin | Full patient registration (account + profile): sp_RegisterPatient. No token = self-signup (landing page); a SuperAdmin or Admin token = registered by staff from their portal |
| POST | `/patient-auth/login` | — | sp_GetPatientForLogin |
| POST | `/doctor-auth/register` | SuperAdmin | Full doctor registration (account + profile in one call): sp_RegisterDoctor |
| POST | `/doctor-auth/login` | — | sp_GetDoctorForLogin |
| POST | `/pharmacist-auth/register` | SuperAdmin | Full pharmacist registration (account + profile, one transaction): sp_CreatePharmacistAccount + sp_CreatePharmacistProfile |
| POST | `/pharmacist-auth/login` | — | sp_GetPharmacistForLogin |
| POST | `/admin-auth/register` | SuperAdmin | sp_CreateAdminAccount |
| POST / GET / PUT | `/superadmin-profile` | SuperAdmin | sp_Create / Get / UpdateSuperAdminProfile |
| GET | `/superadmin/users[?roleName=Doctor&isActive=true]` | SuperAdmin | sp_SuperAdmin_GetUsers |
| GET | `/superadmin/users/:id` | SuperAdmin | sp_SuperAdmin_GetUserById |
| PUT | `/superadmin/users/:id` | SuperAdmin | sp_SuperAdmin_UpdateUser |
| PATCH | `/superadmin/users/:id/status` | SuperAdmin | sp_SuperAdmin_SetUserActive |
| PATCH | `/superadmin/users/:id/lock` | SuperAdmin | sp_SuperAdmin_SetUserLock |
| PATCH | `/superadmin/users/:id/password` | SuperAdmin | sp_SuperAdmin_ResetPassword |
| DELETE | `/superadmin/users/:id` | SuperAdmin | sp_SuperAdmin_DeleteUser |
| POST | `/admin-profile` | Admin | sp_CreateAdminProfile |
| GET | `/admin-profile/patients[/:key]` | Admin, SuperAdmin | sp_AdminViewPatientProfile |
| GET | `/superadmin/patients` | SuperAdmin | All patients, complete profile: sp_AdminViewPatientProfile + sp_GetPatientProfile per patient |
| GET | `/superadmin/patients/:key` | SuperAdmin | One patient, complete profile: sp_AdminViewPatientProfile + sp_GetPatientProfile (same fields the patient sees) |
| GET | `/admin-profile/doctors[/:key]` | Admin, SuperAdmin | sp_AdminViewDoctorAvailability |
| GET | `/doctor-profiles` | SuperAdmin | sp_Doctor_GetAllDoctors |
| GET / PUT / DELETE | `/doctor-profiles/:key` | SuperAdmin | sp_Doctor_GetProfile / UpdateProfile / DeleteProfile |
| GET / PUT | `/doctor-profile` | Doctor | own profile: sp_GetDoctorProfileByUserId / sp_UpdateDoctorOwnProfile |
| GET | `/doctor-availability/:doctorId` | any signed-in user | sp_GetDoctorAvailability |
| POST | `/doctor-availability` | SuperAdmin, Admin | sp_CreateDoctorAvailability |
| PUT / DELETE | `/doctor-availability/:id` | SuperAdmin, Admin | sp_Update / DeleteDoctorAvailability |
| GET / PUT | `/patient-profile` | Patient | sp_GetPatientProfile / sp_UpdatePatientProfile (the profile is created at registration) |
| GET / PUT | `/pharmacist-profile` | Pharmacist | own profile: sp_GetPharmacistProfile / sp_UpdatePharmacistOwnProfile (requested from the DB team; name, phone, email) |
| GET | `/superadmin/pharmacists` | SuperAdmin | sp_SuperAdmin_GetPharmacists |
| PUT | `/superadmin/pharmacists` | SuperAdmin | sp_UpdatePharmacistProfile (body userId = pharmacist account; name, phone, shift times) |
| GET / PUT | `/superadmin/pharmacists/:id` | SuperAdmin | sp_SuperAdmin_GetPharmacistById / UpdatePharmacist |
| GET | `/superadmin/appointments[?fromDate=&toDate=&doctorId=&patientId=&status=]` | SuperAdmin | sp_SuperAdmin_GetAppointments |
| GET | `/superadmin/appointments/:id` | SuperAdmin | sp_SuperAdmin_GetAppointmentById |
| POST | `/superadmin/appointments` | SuperAdmin | sp_SuperAdmin_BookAppointment |
| PATCH | `/superadmin/appointments/:id/reschedule` | SuperAdmin | sp_RescheduleAppointment |
| PATCH | `/superadmin/appointments/:id/status` | SuperAdmin | sp_UpdateAppointmentStatus |
| POST | `/patient-appointments/book-from-landing` | — | sp_BookAppointmentFromLandingPage (public landing-page booking: fullName, email, phone, dateOfBirth, gender, doctorId, appointmentDateTime, reason) |
| POST | `/patient-appointments` | Patient | sp_BookAppointment |
| GET | `/patient-appointments` | Patient | sp_GetPatientAppointments |
| PATCH | `/patient-appointments/:id/cancel` | Patient | sp_CancelAppointment |
| POST | `/patient-documents` | Patient | sp_AddPatientDocument (form-data: documentName, documentType = Clinical/Surgical/Prescription/Report, documentSource = Present/Past, file; saved under `uploads/`) |
| GET | `/patient-documents` | Patient | sp_GetPatientDocuments |
| GET | `/patient-documents/:id` and `/:id/download` | Patient | sp_GetPatientDocumentById |
| GET | `/health` | — | — |

`CareSphere.postman_collection.json` has every request with example bodies; the login requests save their tokens automatically.

## Layout

```
src/
  app.js, server.js
  config/        env, logger, database (connection pool only)
  middleware/    requireTokenRole, Joi validation, errors
  utils/sp.js    runSp(): runs a stored procedure, turns StatusCode>=400 / RAISERROR into HTTP errors
  utils/lookup.js  id-or-username :key parsing
  modules/       auth, accounts, superadmin-profile, admin-profile, doctor-profiles, patient-profile, patient-registration, doctor-registration, pharmacist-profile, superadmin-appointments,
                 patient-appointments, patient-documents, superadmin-users, doctor-availability
  jobs/          autoHashPasswords (bcrypt-hashes plain-text users.password_hash values)
scripts/check-db.js
sql/            00_create_database, 01_schema, 02_procedures, 03_seed (local Docker DB)
```
# HospitalManagement-Backend
Backend API for the Hospital Management System, handling patients, doctors, appointments, medical records, billing, authentication, and hospital operations.
