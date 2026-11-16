const { runSp } = require("../../utils/sp");
const { hashPassword } = require("../../utils/password");
const { ApiError } = require("../../middleware/error.middleware");

// The DB team's sp_SuperAdmin_* user procedures. @LoggedInUserId is the signed-in SuperAdmin;
// the procedures do their own role check too.
const first = async (promise) => (await promise)[0];

// @RoleName / @IsActive are optional filters: null = all.
// sp_SuperAdmin_GetUsers has no name or phone, so each user gets FullName + Phone from their patient / doctor /
// pharmacist profile (matched on UserId). That is what lets ?search= find users by name or phone.
// ponytail: 3 extra list calls per request, and Admin/SuperAdmin users stay FullName/Phone = null (no list SP for their
// profiles); inactive doctors too (sp_Doctor_GetAllDoctors returns active only). Ask the DB team to join the profile
// tables into sp_SuperAdmin_GetUsers, then delete withNames().
async function list(loggedInUserId, { roleName, isActive }) {
  const [users, people] = await Promise.all([
    runSp(
      "EXEC dbo.sp_SuperAdmin_GetUsers @LoggedInUserId = :loggedInUserId, @RoleName = :roleName, @IsActive = :isActive",
      { loggedInUserId, roleName, isActive }
    ),
    namesByUserId(loggedInUserId),
  ]);
  return users.map((u) => ({ ...u, FullName: null, Phone: null, ...people.get(Number(u.UserId)) }));
}

// UserId -> { FullName, Phone }. A profile list that fails only costs its names; the user list still loads.
async function namesByUserId(loggedInUserId) {
  const safe = (promise) => promise.catch(() => []);
  const fullName = (r) => (r.FullName || r.DoctorName || [r.FirstName, r.LastName].filter(Boolean).join(" ")).trim() || null;
  const lists = await Promise.all([
    safe(require("../admin-profile/admin-profile.service").list("patient", loggedInUserId)),
    safe(require("../doctor-profiles/doctor-profile.service").list(loggedInUserId)),
    safe(require("../pharmacist-profile/pharmacist-profile.service").list(loggedInUserId)),
  ]);
  const map = new Map();
  for (const r of lists.flat()) if (r.UserId != null) map.set(Number(r.UserId), { FullName: fullName(r), Phone: r.Phone ?? null });
  return map;
}

async function getOne(loggedInUserId, userId) {
  const user = await first(runSp("EXEC dbo.sp_SuperAdmin_GetUserById @LoggedInUserId = :loggedInUserId, @UserId = :userId", { loggedInUserId, userId }));
  if (!user) throw new ApiError(404, "User not found.");
  return user;
}

function update(loggedInUserId, userId, { username, email }) {
  return first(runSp(
    "EXEC dbo.sp_SuperAdmin_UpdateUser @LoggedInUserId = :loggedInUserId, @UserId = :userId, @Username = :username, @Email = :email",
    { loggedInUserId, userId, username, email }
  ));
}

function setActive(loggedInUserId, userId, isActive) {
  return first(runSp(
    "EXEC dbo.sp_SuperAdmin_SetUserActive @LoggedInUserId = :loggedInUserId, @UserId = :userId, @IsActive = :isActive",
    { loggedInUserId, userId, isActive }
  ));
}

function setLock(loggedInUserId, userId, isLocked) {
  return first(runSp(
    "EXEC dbo.sp_SuperAdmin_SetUserLock @LoggedInUserId = :loggedInUserId, @UserId = :userId, @IsLocked = :isLocked",
    { loggedInUserId, userId, isLocked }
  ));
}

// Only the bcrypt hash reaches the database, never the plain password.
async function resetPassword(loggedInUserId, userId, newPassword) {
  return first(runSp(
    "EXEC dbo.sp_SuperAdmin_ResetPassword @LoggedInUserId = :loggedInUserId, @UserId = :userId, @PasswordHash = :passwordHash",
    { loggedInUserId, userId, passwordHash: await hashPassword(newPassword) }
  ));
}

function remove(loggedInUserId, userId) {
  return first(runSp("EXEC dbo.sp_SuperAdmin_DeleteUser @LoggedInUserId = :loggedInUserId, @UserId = :userId", { loggedInUserId, userId }));
}

module.exports = { list, getOne, update, setActive, setLock, resetPassword, remove };
