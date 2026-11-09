const Joi = require("joi");
const service = require("./admin-profile.service");
const { listPage, isRefined } = require("../../utils/paginate");
const { success } = require("../../utils/response");
const { asyncHandler, ApiError } = require("../../middleware/error.middleware");
const { byIdOrUsername } = require("../../utils/lookup");
const patientProfile = require("../patient-profile/patient-profile.service");
// Staff edit a patient with the same form/rules the patient has on PUT /patient-profile.
const { profileSchema: updatePatientSchema } = require("../patient-profile/patient-profile.controller").schemas;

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

// GET / PUT /admin-profile: the signed-in Admin's own profile. PUT takes the same fields as create (send the complete form).
const get = asyncHandler(async (req, res) => {
  const data = await service.get(req.user.id);
  return success(res, { data, message: data.Message });
});

const update = asyncHandler(async (req, res) => {
  const data = await service.update(req.user.id, req.body);
  return success(res, { data, message: data?.Message || "Admin profile updated." });
});

// ?search= / ?filter[Column]= / ?page= / ?pageSize= (see utils/paginate.js); applied to the whole list, before paging.
const listOf = (kind) => asyncHandler(async (req, res) => success(res, listPage(await service.list(kind, req.user.id), req.query)));

const getOneOf = (kind) =>
  asyncHandler(async (req, res) => success(res, { data: await service.getOne(kind, req.user.id, byIdOrUsername(req.params.key)) }));

// Admin and SuperAdmin: patients with the COMPLETE profile, the same fields the patient sees on GET /patient-profile
// (relative details, allergies, height, weight, MRN...). The admin view finds the patients and gives us their UserIds.
// Guest patients from landing-page booking have no UserId (no login), so they keep only the admin view's fields;
// so does a patient whose profile row is missing (404), instead of failing the whole list.
const withFullProfile = async (row) => {
  if (!row.UserId) return row;
  const full = await patientProfile.get(row.UserId).catch((err) => (err.status === 404 ? null : Promise.reject(err)));
  return { ...row, ...full };
};

// ponytail: one sp_GetPatientProfile call per patient. Without search/filters only the patients ON THE PAGE are enriched (cut first,
// so pageSize caps the extra calls). With search/filters every patient is enriched first, so the search sees every field
// (relative name, allergies, address...); that is one call per patient in the hospital, so keep an eye on it as the list grows.
// Once the DB team returns every column from sp_AdminViewPatientProfile, delete withFullProfile.
const listPatientsFull = asyncHandler(async (req, res) => {
  const rows = await service.list("patient", req.user.id);
  if (isRefined(req.query)) return success(res, listPage(await Promise.all(rows.map(withFullProfile)), req.query));
  const { data, meta } = listPage(rows, req.query);
  return success(res, { data: await Promise.all(data.map(withFullProfile)), meta });
});

const getPatientFull = asyncHandler(async (req, res) => {
  const row = await service.getOne("patient", req.user.id, byIdOrUsername(req.params.key));
  return success(res, { data: await withFullProfile(row) });
});

// Admin / SuperAdmin edit a patient's profile. sp_UpdatePatientProfile is keyed by the PATIENT's UserId (it has no caller parameter),
// so the id in the URL is resolved to that UserId first. Send the complete form (same fields as PUT /patient-profile).
// ponytail: the procedure doesn't record who made the edit; ask the DB team for an @UpdatedByUserId if you need that audit trail.
const updatePatient = asyncHandler(async (req, res) => {
  const row = await service.getOne("patient", req.user.id, byIdOrUsername(req.params.key));
  if (!row.UserId) {
    throw new ApiError(400, "This patient has no login account (booked as a guest from the landing page), so the profile can't be edited here.");
  }
  const data = await patientProfile.update(row.UserId, req.body);
  return success(res, { data, message: data?.Message || "Patient profile updated." });
});

module.exports = { create, get, update, listOf, getOneOf, getPatientFull, listPatientsFull, updatePatient, schemas: { createSchema, updatePatientSchema } };
