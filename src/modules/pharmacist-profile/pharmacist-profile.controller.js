const Joi = require("joi");
const service = require("./pharmacist-profile.service");
const { listPage } = require("../../utils/paginate");
const { success } = require("../../utils/response");
const { asyncHandler } = require("../../middleware/error.middleware");
const { createAccountSchema } = require("../accounts/accounts.controller").schemas;
const rules = require("../../utils/rules");

// Optional fields default to null because the procedures take every parameter.
const optional = (schema) => schema.allow(null).default(null);

// "HH:mm" 24-hour, same rule as doctor availability.
const time = require("../doctor-availability/doctor-availability.controller").schemas.slotSchema.extract("startTime").optional();
const name = { firstName: rules.personName(75).required(), lastName: optional(rules.personName(75)) }; // VARCHAR(75) in the procedures
const phone = rules.phone.required();
const email = Joi.string().trim().lowercase().email().max(150);

// Pharmacist's own profile: sp_Create/UpdatePharmacistProfile take no email.
const profileSchema = Joi.object({
  ...name,
  phone,
  // Both procedures require shift times. "HH:mm" strings compare correctly as text.
  shiftStartTime: time.required(),
  shiftEndTime: time.required().custom((end, helpers) => {
    const start = helpers.state.ancestors[0].shiftStartTime;
    return start && end <= start ? helpers.message("shiftEndTime must be after shiftStartTime.") : end;
  }),
});

// SuperAdmin profile update (PUT /superadmin/pharmacists): same fields plus the pharmacist's account id.
const createSchema = profileSchema.keys({ userId: Joi.number().integer().positive().required() });

// SuperAdmin registration form: profile + login account (confirm password is checked by the frontend only).
const registerSchema = profileSchema.keys({
  email: email.required(),
  username: createAccountSchema.extract("username"),
  password: createAccountSchema.extract("password"),
});

// SuperAdmin update: sp_SuperAdmin_UpdatePharmacist takes no shift times.
const superAdminUpdateSchema = Joi.object({
  ...name,
  phone,
  email: optional(email),
});
// The pharmacist's own update: name, phone, email (shift times are assigned by the SuperAdmin).
const ownUpdateSchema = superAdminUpdateSchema.keys({ email: email.required() });
const idParamSchema = Joi.object({ id: Joi.number().integer().positive().required() });

// SuperAdmin registers a pharmacist (account + profile); their token id is recorded as the creator.
const register = asyncHandler(async (req, res) => {
  const data = await service.register(req.user.id, req.body);
  return success(res, { data, message: data?.Message || "Pharmacist registered.", status: 201 });
});

// Pharmacist: own profile only; the user id comes from the token, never the body.
const get = asyncHandler(async (req, res) => {
  const data = await service.get(req.user.id);
  return success(res, { data, message: data.Message || "OK" });
});

// SuperAdmin: body userId = the pharmacist's account; UpdatedByUserId = the SuperAdmin's token id.
const update = asyncHandler(async (req, res) => {
  const data = await service.update(req.user.id, req.body);
  return success(res, { data, message: data?.Message || "Pharmacist profile updated." });
});

const updateOwn = asyncHandler(async (req, res) => {
  const data = await service.updateOwn(req.user.id, req.body);
  return success(res, { data, message: data?.Message || "Profile updated." });
});

// SuperAdmin: :id = PharmacistId; LoggedInUserId is the SuperAdmin's token id.
const list = asyncHandler(async (req, res) => {
  const { data, meta } = listPage(await service.list(req.user.id), req.query);
  return success(res, { data, meta, message: `${meta.total} pharmacist(s) found.` });
});

const getById = asyncHandler(async (req, res) => {
  const data = await service.getById(req.user.id, req.params.id);
  return success(res, { data, message: data.Message || "OK" });
});

const updateById = asyncHandler(async (req, res) => {
  const data = await service.updateById(req.user.id, req.params.id, req.body);
  return success(res, { data, message: data?.Message || "Pharmacist updated." });
});

module.exports = { register, get, update, updateOwn, list, getById, updateById, schemas: { profileSchema, createSchema, registerSchema, superAdminUpdateSchema, ownUpdateSchema, idParamSchema } };
