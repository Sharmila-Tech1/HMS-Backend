const { runSp } = require("../../utils/sp");

// The DB team's patient procedures, keyed by the signed-in patient's user id:
//   sp_GetPatientProfile @UserId     sp_UpdatePatientProfile @UserId + PROFILE_PARAMS
// The profile itself is created at registration (sp_RegisterPatient, patient-registration module).
const PROFILE_PARAMS = `@FirstName = :firstName, @LastName = :lastName, @DateOfBirth = :dateOfBirth, @Gender = :gender,
  @Phone = :phone, @Email = :email, @Address = :address, @BloodGroup = :bloodGroup,
  @Height = :height, @Weight = :weight, @Allergies = :allergies,
  @RelativeName = :relativeName, @RelativeRelationship = :relativeRelationship, @RelativePhone = :relativePhone`;

const first = async (promise) => (await promise)[0];

async function get(userId) {
  const row = await first(runSp("EXEC dbo.sp_GetPatientProfile @UserId = :userId", { userId }));
  return row && { ...row, FullName: [row.FirstName, row.LastName].filter(Boolean).join(" ") };
}

function update(userId, profile) {
  return first(runSp(`EXEC dbo.sp_UpdatePatientProfile @UserId = :userId, ${PROFILE_PARAMS}`, { ...profile, userId }));
}

module.exports = { get, update, PROFILE_PARAMS };
