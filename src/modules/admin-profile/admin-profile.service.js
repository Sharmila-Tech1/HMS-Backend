const { runSp } = require("../../utils/sp");
const { ApiError } = require("../../middleware/error.middleware");
const { hhmm } = require("../doctor-availability/doctor-availability.service");

const PROFILE_PARAMS = `@FirstName = :firstName, @LastName = :lastName,
      @Phone = :phone, @Email = :email, @Designation = :designation, @Department = :department`;

async function create(userId, profile) {
  const [row] = await runSp(`EXEC dbo.sp_CreateAdminProfile @UserId = :userId, ${PROFILE_PARAMS}`, { ...profile, userId });
  return row;
}

async function get(userId) {
  const [row] = await runSp("EXEC dbo.sp_GetAdminProfile @UserId = :userId", { userId });
  if (!row) throw new ApiError(404, "Admin profile not found.");
  return row;
}

async function update(userId, profile) {
  const [row] = await runSp(`EXEC dbo.sp_UpdateAdminProfile @UserId = :userId, ${PROFILE_PARAMS}`, { ...profile, userId });
  return row;
}

// sp_AdminViewPatientProfile takes @AdminUserId + an optional id (null = all).
// usp_DoctorAvailability_AdminView takes no parameters (confirmed by `npm run check:db`), so its id filter runs here.
const VIEWS = {
  patient: { sp: "sp_AdminViewPatientProfile", idParam: "PatientId", label: "Patient" },
  doctor: { sp: "usp_DoctorAvailability_AdminView", idParam: "DoctorId", label: "Doctor", noParams: true },
};

async function list(kind, adminUserId, id = null) {
  const { sp, idParam, noParams } = VIEWS[kind];
  if (!noParams) {
    // Newest patient first (highest PatientId), before paging, so page 1 holds the latest registrations.
    // ponytail: sorted here; drop this once sp_AdminViewPatientProfile has ORDER BY id DESC.
    const rows = await runSp(`EXEC dbo.${sp} @AdminUserId = :adminUserId, @${idParam} = :id`, { adminUserId, id });
    return rows.sort((x, y) => Number(y[idParam]) - Number(x[idParam]));
  }
  // This SP names the doctor's id column "doctorId" and returns SQL TIME as 1970-01-01 Dates; give the API "HH:mm".
  const rows = (await runSp(`EXEC dbo.${sp}`)).map((r) => ({ ...r, StartTime: hhmm(r.StartTime), EndTime: hhmm(r.EndTime) }));
  // Newest doctor first; a doctor's slots stay together in the procedure's order (sort is stable).
  // ponytail: sorted here; drop the sort once usp_DoctorAvailability_AdminView has ORDER BY doctorId DESC.
  const did = (r) => r[idParam] ?? r.doctorId ?? r.id;
  rows.sort((a, b) => Number(did(b)) - Number(did(a)));
  return id ? rows.filter((r) => String(did(r)) === String(id)) : rows;
}

const usernameOf = (row) => Object.entries(row).find(([k]) => k.toLowerCase() === "username")?.[1];

async function getOne(kind, adminUserId, { id, username }) {
  const view = VIEWS[kind];
  let row;
  if (id) [row] = await list(kind, adminUserId, id);
  else {
    // The DB team's view SPs have no @Username, so match it against the full list.
    // ponytail: O(n) scan; ask the DB team for an @Username param if these lists get large.
    const rows = await list(kind, adminUserId);
    if (rows.length && usernameOf(rows[0]) === undefined) {
      throw new ApiError(400, `${view.label} lookup by username isn't supported (${view.sp} returns no Username). Use the id.`);
    }
    row = rows.find((r) => String(usernameOf(r)).toLowerCase() === username.toLowerCase());
  }
  if (!row) throw new ApiError(404, `${view.label} not found.`);
  return row;
}

module.exports = { create, get, update, list, getOne };
