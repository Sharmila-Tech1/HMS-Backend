const { QueryTypes } = require("sequelize");
const { sequelize } = require("../../config/database");
const { runSp } = require("../../utils/sp");
const { hashPassword } = require("../../utils/password");
const { PROFILE_PARAMS } = require("../patient-profile/patient-profile.service");

// Registration form fields the database still has nowhere to store (they belong to a visit, not the patient).
// Validated and listed back as "notSaved" until the DB team adds them.
const NOT_STORED = ["department", "doctorId", "admissionType", "chiefComplaint"];

// The MRN must exist before the insert, and the user id doesn't yet: "PAT" + base-36 millisecond timestamp (11 chars).
// ponytail: unique unless two registrations land in the same millisecond; let sp_RegisterPatient generate it if the DB team prefers.
const newMrn = () => `PAT${Date.now().toString(36).toUpperCase()}`;

// sp_RegisterPatient creates the login account and the patient profile together (one call, the procedure's own transaction).
// createdByUserId: the SuperAdmin/Admin's user id, or null for landing-page self-signup (the SP skips its role check on null).
async function register({ username, password, ...profile }, createdByUserId = null) {
  const [row] = await runSp(
    `EXEC dbo.sp_RegisterPatient @CreatedByUserId = :createdByUserId, @Username = :username, @PasswordHash = :passwordHash, @PatientMRN = :patientMrn, ${PROFILE_PARAMS}`,
    { ...profile, createdByUserId, username, passwordHash: await hashPassword(password), patientMrn: newMrn() }
  );
  return { ...row, Username: username };
}

const notSavedFields = (body) => NOT_STORED.filter((f) => body[f] !== null && body[f] !== undefined);

// Same rule as sp_RegisterPatient: an active patient with the same first name + last name + phone (case-insensitive,
// spaces in the phone ignored, so "+91  7654785647" and "+917654785647" match).
async function patientExists({ firstName, lastName, phone }) {
  const [row] = await sequelize.query(
    `SELECT TOP (1) id FROM dbo.Patients WHERE is_active = 1 AND first_name = :firstName AND ISNULL(last_name, '') = :lastName
       AND REPLACE(phone, ' ', '') = REPLACE(:phone, ' ', '')`,
    { replacements: { firstName, lastName: lastName || "", phone }, type: QueryTypes.SELECT }
  );
  return !!row;
}

module.exports = { register, patientExists, notSavedFields, NOT_STORED, newMrn };
