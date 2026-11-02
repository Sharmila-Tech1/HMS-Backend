const Joi = require("joi");
const service = require("./admin-profile.service");
const { paginate } = require("../../utils/paginate");
const { success } = require("../../utils/response");
const { asyncHandler } = require("../../middleware/error.middleware");
const { byIdOrUsername } = require("../../utils/lookup");
const patientProfile = require("../patient-profile/patient-profile.service");

// Lengths mirror the admin_profiles columns. Null designation/department -> the SP's defaults.
const optional = (schema) => schema.allow(null).default(null);

const createSchema = Joi.object({
  firstName: Joi.string().trim().max(100).required(),
  lastName: optional(Joi.string().trim().max(100)),
  phone: Joi.string().trim().max(20).required(),
  email: optional(Joi.string().trim().lowercase().email().max(150)),
  designation: optional(Joi.string().trim().max(100)),
  department: optional(Joi.string().trim().max(100)),
});

// The profile always belongs to the signed-in Admin; the user id comes from the token, never the body.
const create = asyncHandler(async (req, res) => {
  const data = await service.create(req.user.id, req.body);
  return success(res, { data, message: data.Message, status: 201 });
});

const listOf = (kind) => asyncHandler(async (req, res) => success(res, paginate(await service.list(kind, req.user.id), req.query)));

const getOneOf = (kind) =>
  asyncHandler(async (req, res) => success(res, { data: await service.getOne(kind, req.user.id, byIdOrUsername(req.params.key)) }));

// SuperAdmin: patients with the COMPLETE profile, the same fields the patient sees on GET /patient-profile
// (relative details, allergies, height, weight, MRN...). The admin view finds the patients and gives us their UserIds.
// Guest patients from landing-page booking have no UserId (no login), so they keep only the admin view's fields;
// so does a patient whose profile row is missing (404), instead of failing the whole list.
const withFullProfile = async (row) => {
  if (!row.UserId) return row;
  const full = await patientProfile.get(row.UserId).catch((err) => (err.status === 404 ? null : Promise.reject(err)));
  return { ...row, ...full };
};

// ponytail: one sp_GetPatientProfile call per patient ON THE PAGE (cut first, so pageSize caps the extra calls).
// Without ?page/pageSize every patient is loaded; once the DB team returns every column from sp_AdminViewPatientProfile,
// delete withFullProfile.
const listPatientsFull = asyncHandler(async (req, res) => {
  const { data, meta } = paginate(await service.list("patient", req.user.id), req.query);
  return success(res, { data: await Promise.all(data.map(withFullProfile)), meta });
});

const getPatientFull = asyncHandler(async (req, res) => {
  const row = await service.getOne("patient", req.user.id, byIdOrUsername(req.params.key));
  return success(res, { data: await withFullProfile(row) });
});

module.exports = { create, listOf, getOneOf, getPatientFull, listPatientsFull, schemas: { createSchema } };
