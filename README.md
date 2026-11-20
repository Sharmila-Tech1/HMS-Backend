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

`sql/admin_profile.sql` holds the admin procedures this backend owns (run once in SSMS; safe to re-run).
`npm run hash-password -- "Secret123"` prints a bcrypt hash for inserting an account by hand.

## Responses

```json
{ "success": true,  "message": "OK", "data": ... }
{ "success": false, "message": "Reason" }
```
Send `Authorization: Bearer <token>` on every route except logins, patient register, landing-page booking and `/health`.
**Pagination:** every list endpoint (`/superadmin/users`, `/superadmin/patients`, `/admin-profile/patients`, `/admin-profile/doctors`, `/doctor-profiles`, `/superadmin/pharmacists`, `/superadmin/appointments`, `/patient-appointments`, `/patient-documents`) takes optional `?page=1&pageSize=10` (pageSize max 100, default 10) and returns `meta: { total, page, pageSize, totalPages }`. Without them the whole list is returned. Patient, doctor and pharmacist lists are newest first (highest id first). Filters combine with paging, e.g. `/superadmin/users?roleName=Doctor&page=2&pageSize=10`.
**Search + filters (server-side, whole list, before paging)** on `/admin-profile/patients`, `/admin-profile/doctors`, `/superadmin/patients` and `/doctor-profiles`: `?search=raghu` (every word must appear in some column: name, phone with or without +91, MRN, dates, ids...; password/hash columns are never searched) and `?filter[BloodGroup]=B%2B&filter[Department]=Cardiology` (exact, case-insensitive match on a column; empty = All; unknown column -> 400 listing the real columns). **Encode values with `encodeURIComponent`** — a raw `+` (blood groups B+, O+) arrives as a space. `meta` is `{ total, page, pageSize, totalPages, overallTotal }`: `total` is after search/filters, `overallTotal` before (for the "56 total patients" badge). Search/filters/paging run in Node over the procedure's full list; when lists reach thousands of rows ask the DB team for `@Search/@PageNumber/@PageSize` and swap the body of `listPage()` in `utils/paginate.js`.
`:key` in a URL is a **numeric id or a username** — `/admin-profile/patients/2` and `/admin-profile/patients/eleanor` both work (a username is matched in the procedure's list, so it needs the procedure to return a `Username` column).

## Endpoints (`/api/v1`)

| Method | Path | Token | Stored procedure |
|---|---|---|---|
| POST | `/auth/login` | — | users / user_roles / roles. SuperAdmin and Admin accounts only (others get data.StatusCode 403 and use their own `/…-auth/login`) |
| POST | `/auth/superadmin-login` | — | users / user_roles / roles |
| POST | `/auth/admin-login` | — | users / user_roles / roles |
| POST | `/patient-auth/register` | — or SuperAdmin / Admin | Full patient registration (account + profile): sp_RegisterPatient. No token = self-signup (landing page); a SuperAdmin or Admin token = registered by staff from their portal |
| POST | `/patient-auth/login` | — | sp_GetPatientForLogin |
| POST | `/doctor-auth/register` | SuperAdmin | Full doctor registration (account + profile in one call): sp_RegisterDoctor |
| POST | `/doctor-auth/login` | — | sp_GetDoctorForLogin |
| POST | `/pharmacist-auth/register` | SuperAdmin | Full pharmacist registration (account + profile, one transaction): sp_CreatePharmacistAccount + sp_CreatePharmacistProfile |
| POST | `/pharmacist-auth/login` | — | sp_GetPharmacistForLogin |
| GET | `/superadmin/users[?roleName=Doctor&isActive=true]` | SuperAdmin | sp_SuperAdmin_GetUsers |
| GET | `/superadmin/users/:id` | SuperAdmin | sp_SuperAdmin_GetUserById |
| PUT | `/superadmin/users/:id` | SuperAdmin | sp_SuperAdmin_UpdateUser |
| PATCH | `/superadmin/users/:id/status` | SuperAdmin | sp_SuperAdmin_SetUserActive |
| PATCH | `/superadmin/users/:id/lock` | SuperAdmin | sp_SuperAdmin_SetUserLock |
| PATCH | `/superadmin/users/:id/password` | SuperAdmin | sp_SuperAdmin_ResetPassword |
| DELETE | `/superadmin/users/:id` | SuperAdmin | sp_SuperAdmin_DeleteUser |
| POST | `/admin-profile` | Admin | sp_CreateAdminProfile |
| GET | `/admin-profile/patients[/:key]` | Admin, SuperAdmin | Complete patient profile: sp_AdminViewPatientProfile + sp_GetPatientProfile for accounts (supports `search`, `filter[...]`, `page`, `pageSize`) |
| PUT | `/admin-profile/patients/:key` | Admin, SuperAdmin | sp_UpdatePatientProfile, keyed by the patient's UserId. Body = the complete patient form (same as `PUT /patient-profile`). A guest patient with no login account -> 400 |
| GET | `/superadmin/patients` | SuperAdmin, Admin | All patients, complete profile: sp_AdminViewPatientProfile + sp_GetPatientProfile per patient |
| GET | `/superadmin/patients/:key` | SuperAdmin, Admin | One patient, complete profile: sp_AdminViewPatientProfile + sp_GetPatientProfile (same fields the patient sees) |
| GET | `/admin-profile/doctors[/:key]` | Admin, SuperAdmin | sp_AdminViewDoctorAvailability |
| GET | `/doctor-profiles` | Admin, SuperAdmin | sp_Doctor_GetAllDoctors |
| GET / PUT / DELETE | `/doctor-profiles/:key` | SuperAdmin | sp_Doctor_GetProfile / UpdateProfile / DeleteProfile |
| GET / PUT | `/doctor-profile` | Doctor | own profile: sp_GetDoctorProfileByUserId / sp_UpdateDoctorOwnProfile |
| GET | `/patient-appointments/landing-doctors[?departmentId=]` | public | vw_Doctors (id, name, department only) |
| GET | `/patient-appointments/doctors/departments` | Patient | usp_Doctor_GetAllDoctors |
| GET | `/patient-appointments/doctors?departmentId=&page=&pageSize=` | Patient | usp_Doctor_GetAllDoctors (10 per page, no email/phone/login fields) |
| PATCH | `/patient-appointments/:id/reschedule` | Patient | sp_RescheduleAppointment (own appointment, free slot; runs as the patient, no service user needed) |
| GET | `/doctors/departments`, `/doctors?departmentId=` | SuperAdmin, Admin, Patient | usp_Doctor_GetAllDoctors |
| GET | `/doctor-availability/:doctorId/slots?date=` | any signed-in user | usp_DoctorAvailability_GetSlots |
| POST | `/admin/appointments` | Admin | sp_BookAppointment (patient's UserId) |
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
| PATCH | `/superadmin/appointments/:id/status` | SuperAdmin | sp_UpdateAppointmentStatus |
| POST | `/patient-appointments/book-from-landing` | — | sp_BookAppointmentFromLandingPage (public landing-page booking: fullName, email, phone, dateOfBirth, gender, doctorId, appointmentDateTime, reason) |
| POST | `/patient-appointments` | Patient | sp_BookAppointment |
| GET | `/patient-appointments` | Patient | sp_GetPatientAppointments |
| PATCH | `/patient-appointments/:id/cancel` | Patient | sp_CancelAppointment |
| POST | `/patient-documents` | Patient | sp_AddPatientDocument (form-data: documentName, documentType = Clinical/Surgical/Prescription/Report, documentSource = Present/Past, file; saved under `uploads/`) |
| GET | `/patient-documents` | Patient | sp_GetPatientDocuments |
| GET | `/patient-documents/:id` and `/:id/download` | Patient | sp_GetPatientDocumentById |
| POST | `/doctor-prescriptions` | Doctor | sp_Doctor_CreatePrescription (send appointmentId or patientId; `medicines`, `diagnoses`, `labs` are arrays; optional `Idempotency-Key` header so a retry never creates two) |
| GET | `/doctor-prescriptions?search=&status=&category=&fromDate=&toDate=&patientId=&doctorId=&sort=&page=&pageSize=` | Doctor | sp_Doctor_GetPrescriptions (search, filters, sort and paging run in the procedure) |
| GET | `/doctor-prescriptions/presets[?category=]` | Doctor | sp_Doctor_GetPrescriptionPresets |
| GET | `/doctor-prescriptions/medicines?q=&limit=&category=&inStockOnly=` | Doctor | sp_Formulary_SearchMedicines |
| GET / PUT / DELETE | `/doctor-prescriptions/:id` | Doctor | sp_Doctor_GetPrescriptionById / UpdatePrescription (`amendmentNote`) / DeletePrescription (optional `reason`) |
| POST | `/doctor-prescriptions/:id/cancel` | Doctor | sp_Doctor_CancelPrescription (optional `reason`) |
| POST | `/doctor-prescriptions/:id/refill` | Doctor | sp_Doctor_RefillPrescription |
| GET | `/patient-prescriptions[?page=&pageSize=]` and `/patient-prescriptions/:id` | Patient | sp_GetPatientPrescriptions / sp_GetPatientPrescriptionById (own prescriptions only) |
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
sql/admin_profile.sql
```
