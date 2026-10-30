const { runSp } = require("../../utils/sp");
const { hashPassword } = require("../../utils/password");
const { PROFILE_PARAMS, splitName } = require("../patient-profile/patient-profile.service");

// Registration form fields the database still has nowhere to store (they belong to a visit, not the patient).
// Validated and listed back as "notSaved" until the DB team adds them.
const NOT_STORED = ["department", "doctorId", "admissionType", "chiefComplaint"];

// The MRN must exist before the insert, and the user id doesn't yet: "PAT" + base-36 millisecond timestamp (11 chars).
// ponytail: unique unless two registrations land in the same millisecond; let sp_RegisterPatient generate it if the DB team prefers.
const newMrn = () => `PAT${Date.now().toString(36).toUpperCase()}`;

// sp_RegisterPatient creates the login account and the patient profile together (one call, the procedure's own transaction).
async function register({ username, password, ...profile }) {
  const [row] = await runSp(
    `EXEC dbo.sp_RegisterPatient @Username = :username, @PasswordHash = :passwordHash, @PatientMRN = :patientMrn, ${PROFILE_PARAMS}`,
    { ...splitName(profile), username, passwordHash: await hashPassword(password), patientMrn: newMrn() }
  );
  return { ...row, Username: username };
}

const notSavedFields = (body) => NOT_STORED.filter((f) => body[f] !== null && body[f] !== undefined);

module.exports = { register, notSavedFields, NOT_STORED, newMrn };
