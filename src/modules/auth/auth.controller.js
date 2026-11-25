const Joi = require("joi");
const service = require("./auth.service");
const { success } = require("../../utils/response");
const { asyncHandler } = require("../../middleware/error.middleware");

const loginSchema = Joi.object({
  usernameOrEmail: Joi.string().trim().required(),
  password: Joi.string().min(6).required(),
});

// Failed logins answer with their real HTTP status (401/403/404/423); body keeps message + data (StatusCode, Message, ...).
const respond = (res, result) =>
  result.StatusCode >= 400
    ? res.status(result.StatusCode).json({ success: false, message: result.Message, data: result })
    : success(res, { data: result, message: result.Message });

const superAdminLogin = asyncHandler(async (req, res) =>
  respond(res, await service.loginWithUsernameOrEmail(req.body.usernameOrEmail, req.body.password)));

const adminLogin = asyncHandler(async (req, res) =>
  respond(res, await service.loginAsAdmin(req.body.usernameOrEmail, req.body.password)));

// POST /auth/login: SuperAdmin and Admin only (no role selection). data.RoleName ("SuperAdmin" | "Admin") tells the frontend which
// module to open; the token carries the same role, so each module's APIs still check it. Doctor, Pharmacist and Patient accounts get
// StatusCode 403 here and sign in at /doctor-auth/login, /pharmacist-auth/login and /patient-auth/login.
const login = asyncHandler(async (req, res) =>
  respond(res, await service.loginAnyRole(req.body.usernameOrEmail, req.body.password)));

module.exports = { login, superAdminLogin, adminLogin, schemas: { loginSchema } };
