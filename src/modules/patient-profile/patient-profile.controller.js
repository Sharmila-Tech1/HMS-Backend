const Joi = require("joi");
const service = require("./patient-profile.service");
const { success } = require("../../utils/response");
const { asyncHandler } = require("../../middleware/error.middleware");
const rules = require("../../utils/rules");

// Required/optional and lengths mirror sp_RegisterPatient / sp_UpdatePatientProfile. Optional fields default to null.
const optional = (schema) => schema.allow(null).default(null);

const profileSchema = Joi.object({
  firstName: rules.personName(100).required(),
  lastName: rules.personName(100).allow(null).empty("").default(null),
  phone: rules.phone.required(),
  email: optional(Joi.string().trim().lowercase().email().max(150)),
  gender: Joi.string().valid("Male", "Female", "Other").required(),
  dateOfBirth: Joi.date().iso().min("1900-01-01").max("now").raw().required(), // raw: pass "YYYY-MM-DD" through, not a Date object
  bloodGroup: Joi.string().valid("A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-").required(), // sp_UpdatePatientProfile rejects NULL
  address: Joi.string().trim().max(500).required(),
  height: optional(Joi.number().positive().max(300)), // cm
  weight: optional(Joi.number().positive().max(500)), // kg
  allergies: optional(Joi.string().trim().max(1000)),
  // Accompanying relative / attendant
  relativeName: optional(rules.personName(100)),
  relativeRelationship: optional(Joi.string().trim().max(50)),
  relativePhone: optional(rules.phone),
});

// A patient only ever touches their own profile; the user id comes from the token, never the body.
// The profile is created at registration (/patient-auth/register or /superadmin/patients), so only GET / PUT here.
const get = asyncHandler(async (req, res) => {
  const data = await service.get(req.user.id);
  return success(res, { data, message: data.Message });
});

const update = asyncHandler(async (req, res) => {
  const data = await service.update(req.user.id, req.body);
  return success(res, { data, message: data.Message });
});

module.exports = { get, update, schemas: { profileSchema } };
