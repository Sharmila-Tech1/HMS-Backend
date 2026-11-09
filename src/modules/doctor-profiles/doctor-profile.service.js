const { runSp } = require("../../utils/sp");
const { ApiError } = require("../../middleware/error.middleware");

// Every doctor profile procedure (sp_RegisterDoctor, sp_Doctor_UpdateProfile, sp_UpdateDoctorOwnProfile) takes these.
const PROFILE_PARAMS = `@FirstName = :firstName, @LastName = :lastName, @Gender = :gender, @Phone = :phone,
  @Email = :email, @QualificationDegree = :qualificationDegree, @Specialization = :specialization,
  @YearsOfExperience = :yearsOfExperience, @ConsultationFee = :consultationFee, @AvailableDays = :availableDays,
  @ShiftTime = :shiftTime, @OpdCabin = :opdCabin, @DutyStatus = :dutyStatus, @RegistrationNumber = :registrationNumber`;

const pick = (row, ...keys) => keys.map((k) => row?.[k]).find((v) => v !== undefined && v !== null);

// sp_Doctor_GetAllDoctors takes no parameters (confirmed by `npm run check:db`); Admin and SuperAdmin can list doctors.
// Newest doctor first (highest DoctorId), before paging, so page 1 holds the latest registrations.
// ponytail: sorted here; drop the sort once sp_Doctor_GetAllDoctors has ORDER BY id DESC.
const doctorId = (row) => Number(pick(row, "DoctorId", "Id", "id"));
async function list(options = {}) {
  const rows = await runSp("EXEC dbo.sp_Doctor_GetAllDoctors", {}, options);
  return rows.sort((a, b) => doctorId(b) - doctorId(a));
}

// :key is a DoctorId or a username. There is no SP that looks a doctor up by username,
// so a username is matched against the active-doctor list.
// ponytail: O(n) scan of active doctors; ask the SQL team for an @Username param if the list grows large.
async function resolveDoctorId(loggedInUserId, { id, username }) {
  if (id) return id;
  const doctors = await list();
  const match = doctors.find((d) => String(pick(d, "Username", "UserName", "username") || "").toLowerCase() === username.toLowerCase());
  if (!match) throw new ApiError(404, "Doctor not found.");
  return pick(match, "DoctorId", "Id", "id");
}

async function getOne(loggedInUserId, lookup) {
  const doctorId = await resolveDoctorId(loggedInUserId, lookup);
  const [profile] = await runSp(
    "EXEC dbo.sp_Doctor_GetProfile @LoggedInUserId = :loggedInUserId, @DoctorId = :doctorId",
    { loggedInUserId, doctorId }
  );
  if (!profile) throw new ApiError(404, "Doctor not found.");
  return profile;
}

async function update(loggedInUserId, lookup, profile) {
  const doctorId = await resolveDoctorId(loggedInUserId, lookup);
  const [row] = await runSp(
    `EXEC dbo.sp_Doctor_UpdateProfile @LoggedInUserId = :loggedInUserId, @DoctorId = :doctorId, ${PROFILE_PARAMS}`,
    { ...profile, loggedInUserId, doctorId }
  );
  return row;
}

async function remove(loggedInUserId, lookup) {
  const doctorId = await resolveDoctorId(loggedInUserId, lookup);
  const [row] = await runSp(
    "EXEC dbo.sp_Doctor_DeleteProfile @LoggedInUserId = :loggedInUserId, @DoctorId = :doctorId",
    { loggedInUserId, doctorId }
  );
  return row;
}

// Dropdowns for the registration / booking forms, built from sp_Doctor_GetAllDoctors (no extra procedure).
// ponytail: reads the whole doctor list per call; fine for a hospital's doctor count. Ask the DB team for
// sp_GetSpecializations / sp_GetDoctorsBySpecialization if this ever gets slow.
const SPECIALIZATION_KEYS = ["Specialization", "specialization", "Speciality", "speciality"];
const specializationOf = (row) => String(pick(row, ...SPECIALIZATION_KEYS) ?? "").trim();

async function doctorsWithSpecialization() {
  const doctors = await list();
  // If the procedure doesn't return the column, say so instead of quietly showing an empty dropdown.
  if (doctors.length && doctors.every((d) => pick(d, ...SPECIALIZATION_KEYS) === undefined)) {
    throw new ApiError(500, "sp_Doctor_GetAllDoctors returns no Specialization column; ask the DB team to add it.");
  }
  return doctors;
}

// Unique specializations, case-insensitive ("cardiology" and "Cardiology " count once), A to Z.
async function specializations() {
  const unique = new Map();
  for (const d of await doctorsWithSpecialization()) {
    const name = specializationOf(d);
    if (name && !unique.has(name.toLowerCase())) unique.set(name.toLowerCase(), name);
  }
  return [...unique.values()].sort((a, b) => a.localeCompare(b));
}

// Doctors of one specialization (case-insensitive), newest first like the main list. No filter = every doctor.
async function bySpecialization(specialization) {
  const doctors = await doctorsWithSpecialization();
  if (!specialization) return doctors;
  const wanted = specialization.trim().toLowerCase();
  return doctors.filter((d) => specializationOf(d).toLowerCase() === wanted);
}

module.exports = { specializations, bySpecialization, list, getOne, update, remove, pick, PROFILE_PARAMS };
