const { runSp } = require("../../utils/sp");
const { ApiError } = require("../../middleware/error.middleware");
const { groupDoctors } = require("../doctor-availability/doctor-availability.service");

// usp_RegisterDoctor, usp_Doctor_UpdateProfile and usp_Doctor_UpdateOwnProfile all take these
// (the first two also take @DoctorCode, passed separately). The API field qualificationDegree is sent as @Qualification.
const PROFILE_PARAMS = `@FirstName = :firstName, @LastName = :lastName, @Gender = :gender, @Phone = :phone,
  @Email = :email, @Qualification = :qualification, @DepartmentId = :departmentId,
  @YearsOfExperience = :yearsOfExperience, @ConsultationFee = :consultationFee, @AvailableDays = :availableDays,
  @OpdStartTime = :opdStartTime, @OpdEndTime = :opdEndTime, @OpdCabin = :opdCabin, @DutyStatus = :dutyStatus,
  @RegistrationNumber = :registrationNumber`;
// usp_Doctor_CreateProfile and usp_Doctor_UpdateProfile also take the joining / last working dates.
const STAFF_DATES = "@DateOfJoining = :dateOfJoining, @EndOfWorkingDate = :endOfWorkingDate";

const pick = (row, ...keys) => keys.map((k) => row?.[k]).find((v) => v !== undefined && v !== null);

// Whatever the procedure calls the department column, the API always also returns it as "Specialization" (and "DepartmentName").
const DEPT_KEYS = ["Specialization", "specialization", "DepartmentName", "department_name", "Department", "departmentName"];
function withSpecialization(row) {
  if (!row || typeof row !== "object") return row;
  const v = pick(row, ...DEPT_KEYS);
  return v === undefined ? row : { ...row, Specialization: v, DepartmentName: v };
}

// usp_Doctor_GetAllDoctors takes @LoggedInUserId (Admin and SuperAdmin can list doctors). Each doctor comes back once,
// with their slots under "availability" (see groupDoctors). Newest doctor first (highest id), before paging.
// ponytail: sorted here; drop the sort once the procedure has ORDER BY id DESC.
const ID_KEYS = ["DoctorId", "doctorId", "Id", "id"];
const doctorId = (row) => Number(pick(row, ...ID_KEYS));
async function list(loggedInUserId, options = {}) {
  const rows = await runSp("EXEC dbo.usp_Doctor_GetAllDoctors @LoggedInUserId = :loggedInUserId", { loggedInUserId }, options);
  return groupDoctors(rows).map(withSpecialization).sort((a, b) => doctorId(b) - doctorId(a));
}

// :key is a DoctorId or a username. No procedure looks a doctor up by username, so a username is matched against
// the doctor list: by the Username column when the list has one, otherwise through users.username -> the doctor's UserId.
// ponytail: O(n) scan of active doctors; ask the DB team for an @Username param if the list grows large.
async function resolveDoctorId(loggedInUserId, { id, username }) {
  if (id) return id;
  const doctors = await list(loggedInUserId);
  const hasUsername = doctors.some((d) => pick(d, "Username", "UserName", "username") !== undefined);
  let match;
  if (hasUsername) {
    match = doctors.find((d) => String(pick(d, "Username", "UserName", "username") || "").toLowerCase() === username.toLowerCase());
  } else {
    const userId = await require("../accounts/accounts.service").userIdByUsername(username);
    match = userId && doctors.find((d) => String(pick(d, "UserId", "userId", "user_id")) === String(userId));
  }
  if (!match) throw new ApiError(404, "Doctor not found.");
  return pick(match, ...ID_KEYS);
}

async function profileRow(loggedInUserId, doctorId) {
  const [profile] = await runSp(
    "EXEC dbo.usp_Doctor_GetProfile @LoggedInUserId = :loggedInUserId, @DoctorId = :doctorId",
    { loggedInUserId, doctorId }
  );
  if (!profile) throw new ApiError(404, "Doctor not found.");
  return withSpecialization(profile);
}

const getOne = async (loggedInUserId, lookup) => profileRow(loggedInUserId, await resolveDoctorId(loggedInUserId, lookup));

// usp_Doctor_UpdateProfile needs @DoctorCode. Use the one sent in the body, else keep the doctor's current code
// (read from their profile first) so an update never blanks it.
async function update(loggedInUserId, lookup, profile) {
  const doctorId = await resolveDoctorId(loggedInUserId, lookup);
  // The procedure raises "Doctor not found." for an unknown id. The profile is read only to keep the current code.
  const doctorCode = profile.doctorCode ?? pick(await profileRow(loggedInUserId, doctorId), "DoctorCode", "doctorCode", "doctor_code") ?? null;
  const [row] = await runSp(
    `EXEC dbo.usp_Doctor_UpdateProfile @LoggedInUserId = :loggedInUserId, @DoctorId = :doctorId, @DoctorCode = :doctorCode, ${PROFILE_PARAMS}, ${STAFF_DATES}`,
    { ...profile, loggedInUserId, doctorId, doctorCode }
  );
  return row;
}

// usp_Doctor_CreateProfile: a profile for an EXISTING user that already has the Doctor role (userId or username).
// For a brand-new doctor (account + profile together) use POST /doctor-auth/register.
const newDoctorCode = () => `DOC${Date.now().toString(36).toUpperCase()}`;
async function create(loggedInUserId, { userId, username, ...profile }) {
  const id = userId ?? (await require("../accounts/accounts.service").userIdByUsername(username));
  if (!id) throw new ApiError(404, "User not found.");
  const [row] = await runSp(
    `EXEC dbo.usp_Doctor_CreateProfile @LoggedInUserId = :loggedInUserId, @UserId = :userId, @DoctorCode = :doctorCode, ${PROFILE_PARAMS}, ${STAFF_DATES}`,
    { ...profile, loggedInUserId, userId: id, doctorCode: profile.doctorCode ?? newDoctorCode() }
  );
  return row;
}

async function remove(loggedInUserId, lookup) {
  const doctorId = await resolveDoctorId(loggedInUserId, lookup);
  const [row] = await runSp(
    "EXEC dbo.usp_Doctor_DeleteProfile @LoggedInUserId = :loggedInUserId, @DoctorId = :doctorId",
    { loggedInUserId, doctorId }
  );
  return row;
}

// Dropdowns for the registration / booking forms, built from usp_Doctor_GetAllDoctors (no extra procedure).
// ponytail: reads the whole doctor list per call; fine for a hospital's doctor count. Ask the DB team for
// usp_Doctor_GetSpecializations / a specialization filter if this ever gets slow.
// The Doctors column is now department_name; the procedure may return it under that name or the old alias.
const SPECIALIZATION_KEYS = ["Specialization", "specialization", "Speciality", "speciality", "DepartmentName", "department_name", "Department", "departmentName"];
const specializationOf = (row) => String(pick(row, ...SPECIALIZATION_KEYS) ?? "").trim();

async function doctorsWithSpecialization(loggedInUserId) {
  const doctors = await list(loggedInUserId);
  // Only a missing column is an error; a doctor whose department is NULL (not assigned yet) just has no speciality.
  // If the procedure doesn't return the column, say so instead of quietly showing an empty dropdown.
  if (doctors.length && doctors.every((d) => !SPECIALIZATION_KEYS.some((k) => k in d))) {
    throw new ApiError(500, "usp_Doctor_GetAllDoctors returns no Specialization or DepartmentName column; ask the DB team to add it.");
  }
  return doctors;
}

// Unique specializations, case-insensitive ("cardiology" and "Cardiology " count once), A to Z.
async function specializations(loggedInUserId) {
  const unique = new Map();
  for (const d of await doctorsWithSpecialization(loggedInUserId)) {
    const name = specializationOf(d);
    if (name && !unique.has(name.toLowerCase())) unique.set(name.toLowerCase(), name);
  }
  return [...unique.values()].sort((a, b) => a.localeCompare(b));
}

// Departments with their ids, for the registration / booking forms: [{ DepartmentId, DepartmentName }], A to Z.
// ponytail: only departments that already have a doctor; ask the DB team for a departments list procedure for empty ones.
async function departments(loggedInUserId) {
  const unique = new Map();
  for (const d of await doctorsWithSpecialization(loggedInUserId)) {
    const id = pick(d, "DepartmentId", "departmentId", "department_id");
    if (id !== undefined && !unique.has(Number(id))) unique.set(Number(id), { DepartmentId: Number(id), DepartmentName: specializationOf(d) });
  }
  return [...unique.values()].sort((a, b) => a.DepartmentName.localeCompare(b.DepartmentName));
}

// Doctors of one specialization (case-insensitive), newest first like the main list. No filter = every doctor.
async function bySpecialization(loggedInUserId, specialization) {
  const doctors = await doctorsWithSpecialization(loggedInUserId);
  if (!specialization) return doctors;
  const wanted = specialization.trim().toLowerCase();
  return doctors.filter((d) => specializationOf(d).toLowerCase() === wanted);
}

// What a patient (or the public) may see of a doctor: no email, phone, username, user id or registration number.
// Column names are matched ignoring case (the procedure returns camelCase), and sent out as PascalCase.
const PATIENT_FIELDS = ["DoctorId", "DoctorCode", "FirstName", "LastName", "Gender", "Qualification", "DepartmentId", "YearsOfExperience",
  "ConsultationFee", "AvailableDays", "OpdStartTime", "OpdEndTime", "OpdCabin", "DutyStatus", "availability"];
const ci = (row, name) => row[Object.keys(row).find((k) => k.toLowerCase() === name.toLowerCase())];
function patientView(doctor) {
  const out = {};
  for (const f of PATIENT_FIELDS) {
    const v = ci(doctor, f === "DoctorId" ? "doctorId" : f);
    if (v !== undefined) out[f] = v;
  }
  if (out.DoctorId === undefined) out.DoctorId = pick(doctor, ...ID_KEYS);
  out.Specialization = pick(doctor, ...SPECIALIZATION_KEYS) ?? null;
  return out;
}

module.exports = { patientView, withSpecialization, departments, specializations, bySpecialization, list, getOne, create, update, remove, pick, PROFILE_PARAMS };
