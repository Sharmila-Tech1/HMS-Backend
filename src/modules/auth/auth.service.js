const { QueryTypes } = require("sequelize");
const { sequelize } = require("../../config/database");
const { comparePassword } = require("../../utils/password");
const { checkLoginAttempt } = require("./login-attempts");
const { signToken } = require("../../utils/jwt");

/**
 * Superadmin / username-or-email login.
 *
 * ponytail: the real HIMS `users`/`roles`/`user_roles` tables (owned by the
 * DB team, already backing their account-lookup SP) don't match the shape
 * the rest of this app's Sequelize models assume (no `name`/`department`/
 * `status` enum, roles are many-to-many via `user_roles`, not a `role_id`
 * FK). Remodeling every table for one endpoint isn't worth it, so this
 * queries the real columns directly instead of going through User/Role.
 */
// expectedRole: one role, or a list of roles that may use this login (POST /auth/login = SuperAdmin or Admin only).
async function loginByRole(usernameOrEmail, password, expectedRole = null) {
  const allowed = [].concat(expectedRole || []);
  const value = String(usernameOrEmail || "").trim();
  const rows = await sequelize.query(
    `SELECT u.id, u.username, u.email, u.password_hash AS passwordHash,
            u.is_active AS isActive, u.is_locked AS isLocked,
            r.role_name AS roleName
     FROM users u
     LEFT JOIN user_roles ur ON ur.user_id = u.id AND ur.is_active = 1
     LEFT JOIN roles r ON r.id = ur.role_id AND r.is_active = 1
     WHERE u.username = :value OR u.email = :value`,
    { replacements: { value }, type: QueryTypes.SELECT }
  );
  // A user can hold several roles (user_roles); take the one asked for, else the first active one.
  const user = (allowed.length && rows.find((r) => allowed.includes(r.roleName))) || rows.find((r) => r.roleName) || rows[0];

  if (!user) {
    await checkLoginAttempt(null, value, () => false);
    return { StatusCode: 404, Username: null, Email: null, RoleName: null, Message: "Account not found." };
  }
  if (user.isLocked) return { StatusCode: 423, Username: user.username, Email: user.email, RoleName: user.roleName, Message: "This account is locked." };
  if (!user.isActive) return { StatusCode: 403, Username: user.username, Email: user.email, RoleName: user.roleName, Message: "This account is inactive." };
  if (!user.roleName) {
    return { StatusCode: 403, Username: user.username, Email: user.email, RoleName: null, Message: "This account has no active role." };
  }
  if (allowed.length && !allowed.includes(user.roleName)) {
    const Message = allowed.length === 1
      ? `This account is not a ${allowed[0]} account.`
      : `This login is for ${allowed.join(" and ")} accounts only. Use your own module's login.`;
    return { StatusCode: 403, Username: user.username, Email: user.email, RoleName: user.roleName, Message };
  }

  // password_hash must hold a bcrypt hash (generate with
  // src/utils/generatePasswordHash.js when inserting/resetting an account
  // by hand) — any row still holding a plain-text value will fail to log in
  // until it's regenerated.
  const valid = await checkLoginAttempt(user.id, value,
    () => Boolean(user.passwordHash) && comparePassword(password, user.passwordHash));
  if (!valid) return { StatusCode: 401, Username: user.username, Email: user.email, RoleName: user.roleName, Message: "Invalid username/email or password." };

  const token = signToken({ sub: user.id, roleName: user.roleName });
  return {
    StatusCode: 200,
    Username: user.username,
    Email: user.email,
    RoleName: user.roleName,
    Message: `${user.roleName} account found.`,
    token,
  };
}

/** Superadmin module login — only authenticates accounts whose role is SuperAdmin. */
async function loginWithUsernameOrEmail(usernameOrEmail, password) {
  return loginByRole(usernameOrEmail, password, "SuperAdmin");
}

/** Admin module login — only authenticates accounts whose role is Admin. */
async function loginAsAdmin(usernameOrEmail, password) {
  return loginByRole(usernameOrEmail, password, "Admin");
}

/** POST /auth/login: SuperAdmin and Admin only (no role picker). Doctors, pharmacists and patients use their own /…-auth/login. */
async function loginAnyRole(usernameOrEmail, password) {
  return loginByRole(usernameOrEmail, password, ["SuperAdmin", "Admin"]);
}

module.exports = { loginWithUsernameOrEmail, loginAsAdmin, loginAnyRole };