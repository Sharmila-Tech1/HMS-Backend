const Joi = require("joi");
const service = require("./patient-registration.service");
const { success } = require("../../utils/response");
const { asyncHandler } = require("../../middleware/error.middleware");
const { profileSchema } = require("../patient-profile/patient-profile.controller").schemas;
const { createAccountSchema } = require("../accounts/accounts.controller").schemas;

const optional = (schema) => schema.allow(null, "").empty("").default(null);

// Account fields + every profile field (same rules as PUT /patient-profile) + the visit details from the form.
// Relative details are mandatory on the registration form (optional later on PUT /patient-profile).
const registerSchema = profileSchema.keys({
  username: createAccountSchema.extract("username"),
  password: createAccountSchema.extract("password"),
  email: Joi.string().trim().lowercase().email().max(150).required(), // also the login email
  relativeName: Joi.string().trim().max(100).required(),
  relativeRelationship: Joi.string().trim().max(50).required(),
  relativePhone: Joi.string().trim().max(20).required(),
  // Clinical intake: not stored yet (no DB column)
  department: optional(Joi.string().trim().max(100)),
  doctorId: optional(Joi.number().integer().positive()),
  admissionType: optional(Joi.string().trim().max(30)),
  chiefComplaint: optional(Joi.string().trim().max(1000)),
});

const register = asyncHandler(async (req, res) => {
  const data = await service.register(req.body);
  const notSaved = service.notSavedFields(req.body);
  return success(res, {
    data,
    message: data?.Message || "Patient registered.",
    status: 201,
    meta: notSaved.length ? { notSaved, note: "These fields are not stored yet: the database has no column for them." } : undefined,
  });
});

module.exports = { register, schemas: { registerSchema } };
