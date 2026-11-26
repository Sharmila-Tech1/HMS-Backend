const Joi = require("joi");
const service = require("./patient-registration.service");
const { success } = require("../../utils/response");
const { asyncHandler } = require("../../middleware/error.middleware");
const { profileSchema } = require("../patient-profile/patient-profile.controller").schemas;
const { createAccountSchema } = require("../accounts/accounts.controller").schemas;
const { userIdByUsername } = require("../accounts/accounts.service");
const rules = require("../../utils/rules");

const optional = (schema) => schema.allow(null, "").empty("").default(null);

// Account fields + every profile field (same rules as PUT /patient-profile) + the visit details from the form.
// Relative details are mandatory on the registration form (optional later on PUT /patient-profile).
const registerSchema = profileSchema.keys({
  username: createAccountSchema.extract("username"),
  password: createAccountSchema.extract("password"),
  email: Joi.string().trim().lowercase().email().max(150).required(), // also the login email
  relativeName: rules.personName(100).required(),
  relativeRelationship: Joi.string().trim().max(50).required(),
  relativePhone: rules.phone.required(),
  // ponytail: still optional here (only sp_UpdatePatientProfile is known to require it); make it required if sp_RegisterPatient does too.
  bloodGroup: profileSchema.extract("bloodGroup").optional().allow(null).default(null),
  // Clinical intake: not stored yet (no DB column)
  department: optional(Joi.string().trim().max(100)),
  doctorId: optional(Joi.number().integer().positive()),
  admissionType: optional(Joi.string().trim().max(30)),
  chiefComplaint: optional(Joi.string().trim().max(1000)),
});

const register = asyncHandler(async (req, res) => {
  const data = await service.register(req.body, req.user?.id ?? null); // req.user is set only for a valid staff token
  const notSaved = service.notSavedFields(req.body);
  return success(res, {
    data,
    message: data?.Message || "Patient registered.",
    status: 201,
    meta: notSaved.length ? { notSaved, note: "These fields are not stored yet: the database has no column for them." } : undefined,
  });
});

// Live check while typing: usernames are unique across every role (dbo.users), so any form can use it.
const usernameQuerySchema = Joi.object({ username: createAccountSchema.extract("username") });
const usernameAvailable = asyncHandler(async (req, res) => {
  const available = !(await userIdByUsername(req.query.username));
  return success(res, { data: { available }, message: available ? "Username is available." : "Username already exists." });
});

// Live check once name + phone are typed: tells the form whether this patient is already registered.
const patientQuerySchema = Joi.object({
  firstName: profileSchema.extract("firstName"),
  lastName: profileSchema.extract("lastName"),
  phone: profileSchema.extract("phone"),
});
const patientExists = asyncHandler(async (req, res) => {
  const exists = await service.patientExists(req.query);
  return success(res, {
    data: { exists },
    message: exists ? "A patient with this name and phone number already exists." : "No patient with this name and phone number.",
  });
});

module.exports = { register, usernameAvailable, patientExists, schemas: { registerSchema, usernameQuerySchema, patientQuerySchema } };
