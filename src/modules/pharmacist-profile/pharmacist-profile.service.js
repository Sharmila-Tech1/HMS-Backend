const { sequelize } = require("../../config/database");
const { runSp } = require("../../utils/sp");
const accounts = require("../accounts/accounts.service");
const { ApiError } = require("../../middleware/error.middleware");
const { hhmm } = require("../doctor-availability/doctor-availability.service");

// The DB team's pharmacist procedures (parameters confirmed with `npm run check:db`):
//   sp_CreatePharmacistProfile     @UserId, @FirstName, @LastName, @Phone, @ShiftStartTime, @ShiftEndTime, @CreatedByUserId
//   sp_GetPharmacistProfile        @UserId
//   sp_UpdatePharmacistProfile     @UserId, @FirstName, @LastName, @Phone, @ShiftStartTime, @ShiftEndTime, @UpdatedByUserId
//   sp_SuperAdmin_GetPharmacists   @LoggedInUserId
//   sp_SuperAdmin_GetPharmacistById @LoggedInUserId, @PharmacistId
//   sp_SuperAdmin_UpdatePharmacist @LoggedInUserId, @PharmacistId, @FirstName, @LastName, @Phone, @Email
//   sp_UpdatePharmacistOwnProfile  @UserId, @FirstName, @LastName, @Phone, @Email   (requested from the DB team)
const SELF_PARAMS = "@FirstName = :firstName, @LastName = :lastName, @Phone = :phone, @ShiftStartTime = :shiftStartTime, @ShiftEndTime = :shiftEndTime";

const first = async (promise) => (await promise)[0];
// SQL TIME columns arrive as 1970-01-01 Dates; the API returns "HH:mm" like doctor availability.
const withShiftTimes = (row) => row && { ...row, ShiftStartTime: hhmm(row.ShiftStartTime), ShiftEndTime: hhmm(row.ShiftEndTime) };

// Only a SuperAdmin may create one (the procedure checks): userId = the pharmacist's account, createdByUserId = the SuperAdmin.
function create(createdByUserId, profile, options = {}) {
  return first(runSp(
    `EXEC dbo.sp_CreatePharmacistProfile @UserId = :userId, ${SELF_PARAMS}, @CreatedByUserId = :createdByUserId`,
    { ...profile, createdByUserId },
    options
  ));
}

/**
 * SuperAdmin registers a pharmacist: sp_CreatePharmacistAccount + sp_CreatePharmacistProfile in ONE transaction,
 * so a failed profile never leaves a login account without a pharmacist record. Email lives on the account.
 * ponytail: two procedures in an app-side transaction; switch to one sp_RegisterPharmacist if the DB team adds it.
 */
async function register(superAdminId, { username, password, email, ...profile }) {
  const transaction = await sequelize.transaction();
  try {
    const account = await accounts.createAccount("Pharmacist", { username, email, password }, superAdminId, { transaction });
    const userId = accounts.pick(account, "UserId", "user_id", "Id", "id")
      ?? (await accounts.userIdByUsername(username, { transaction }));
    if (userId === undefined) throw new ApiError(500, "sp_CreatePharmacistAccount returned no user id.");

    const created = await create(superAdminId, { ...profile, userId }, { transaction });
    await transaction.commit();
    return { ...created, UserId: created?.UserId ?? userId, Username: username, Email: email };
  } catch (err) {
    await transaction.rollback().catch(() => {}); // a procedure may already have rolled back
    throw err;
  }
}

async function get(userId) {
  const profile = await first(runSp("EXEC dbo.sp_GetPharmacistProfile @UserId = :userId", { userId }));
  if (!profile) throw new ApiError(404, "Pharmacist profile not found.");
  return withShiftTimes(profile);
}

// Also SuperAdmin-only (the procedure checks): userId = the pharmacist's account, updatedByUserId = the SuperAdmin.
function update(updatedByUserId, profile) {
  return first(runSp(
    `EXEC dbo.sp_UpdatePharmacistProfile @UserId = :userId, ${SELF_PARAMS}, @UpdatedByUserId = :updatedByUserId`,
    { ...profile, updatedByUserId }
  ));
}

// The signed-in pharmacist edits their own name, phone and email (shift times stay SuperAdmin-only).
function updateOwn(userId, { firstName, lastName, phone, email }) {
  return first(runSp(
    `EXEC dbo.sp_UpdatePharmacistOwnProfile @UserId = :userId, @FirstName = :firstName, @LastName = :lastName, @Phone = :phone, @Email = :email`,
    { userId, firstName, lastName, phone, email }
  ));
}

async function list(loggedInUserId) {
  const rows = await runSp("EXEC dbo.sp_SuperAdmin_GetPharmacists @LoggedInUserId = :loggedInUserId", { loggedInUserId });
  // Newest pharmacist first (highest PharmacistId), before paging, so page 1 holds the latest registrations.
  // ponytail: sorted here; drop the sort once sp_SuperAdmin_GetPharmacists has ORDER BY id DESC.
  const pharmacistId = (r) => Number(r.PharmacistId ?? r.Id ?? r.id);
  return rows.map(withShiftTimes).sort((a, b) => pharmacistId(b) - pharmacistId(a));
}

async function getById(loggedInUserId, pharmacistId) {
  const pharmacist = await first(runSp(
    "EXEC dbo.sp_SuperAdmin_GetPharmacistById @LoggedInUserId = :loggedInUserId, @PharmacistId = :pharmacistId",
    { loggedInUserId, pharmacistId }
  ));
  if (!pharmacist) throw new ApiError(404, "Pharmacist not found.");
  return withShiftTimes(pharmacist);
}

function updateById(loggedInUserId, pharmacistId, { firstName, lastName, phone, email }) {
  return first(runSp(
    `EXEC dbo.sp_SuperAdmin_UpdatePharmacist @LoggedInUserId = :loggedInUserId, @PharmacistId = :pharmacistId,
      @FirstName = :firstName, @LastName = :lastName, @Phone = :phone, @Email = :email`,
    { loggedInUserId, pharmacistId, firstName, lastName, phone, email }
  ));
}

module.exports = { create, register, get, update, updateOwn, list, getById, updateById };
