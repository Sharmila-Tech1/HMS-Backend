const { runSp } = require("../../utils/sp");
const { hashPassword } = require("../../utils/password");
const { ApiError } = require("../../middleware/error.middleware");
const doctorProfile = require("../doctor-profiles/doctor-profile.service");

const { pick, PROFILE_PARAMS, STAFF_DATES } = doctorProfile;

// SuperAdmin registers a doctor: sp_RegisterDoctor creates the login account and the profile together
// (one call, the procedure's own transaction). The frontend needs the DoctorId (availability, appointments);
// if the result row doesn't carry it, it's looked up in the doctor list.
// The doctor code is generated like the patient MRN ("DOC" + base-36 millisecond timestamp) unless the form sends one.
// ponytail: unique unless two registrations land in the same millisecond; let usp_RegisterDoctor generate it if the DB team prefers.
const newDoctorCode = () => `DOC${Date.now().toString(36).toUpperCase()}`;

async function register(superAdminId, { username, password, ...profile }) {
  const [row = {}] = await runSp(
    `EXEC dbo.sp_RegisterDoctor @CreatedByUserId = :createdByUserId, @Username = :username, @PasswordHash = :passwordHash, @DoctorCode = :doctorCode, ${PROFILE_PARAMS}, ${STAFF_DATES}`,
    { ...profile, doctorCode: profile.doctorCode ?? newDoctorCode(), username, passwordHash: await hashPassword(password), createdByUserId: superAdminId }
  );
  let doctorId = pick(row, "DoctorId", "doctor_id");
  if (doctorId == null) {
    const doctor = (await doctorProfile.list(superAdminId)).find((d) =>
      (row.UserId != null && String(pick(d, "UserId", "user_id")) === String(row.UserId))
      || String(pick(d, "Username", "UserName", "username") || "").toLowerCase() === username.toLowerCase());
    doctorId = pick(doctor, "DoctorId", "Id", "id") ?? null;
  }
  return { ...row, DoctorId: doctorId, Username: username };
}

// The signed-in doctor's own profile, keyed by the token's user id.
async function getOwn(userId) {
  const [row] = await runSp("EXEC dbo.usp_Doctor_GetProfileByUserId @UserId = :userId", { userId });
  if (!row) throw new ApiError(404, "Doctor profile not found.");
  return require("../doctor-profiles/doctor-profile.service").withPhotoUrl(row);
}

async function updateOwn(userId, profile) {
  const [row] = await runSp(
    `EXEC dbo.usp_Doctor_UpdateOwnProfile @UserId = :userId, ${PROFILE_PARAMS}`,
    { ...profile, userId }
  );
  return row;
}

module.exports = { register, getOwn, updateOwn };
