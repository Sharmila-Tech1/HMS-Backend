const Joi = require("joi");
const service = require("./superadmin-profile.service");
const { success } = require("../../utils/response");
const { asyncHandler } = require("../../middleware/error.middleware");
const { PAGE_KEYS, listPage } = require("../../utils/paginate");
const users = require("../superadmin-users/superadmin-users.service");
const adminViews = require("../admin-profile/admin-profile.service");
const doctors = require("../doctor-profiles/doctor-profile.service");
const pharmacists = require("../pharmacist-profile/pharmacist-profile.service");
const appointments = require("../superadmin-appointments/superadmin-appointments.service");

// Lengths mirror the super_admin_profiles columns. The SPs take every parameter, so optional fields default to null.
const optional = (schema) => schema.allow(null).default(null);

const updateSchema = Joi.object({
  firstName: Joi.string().trim().max(100).required(),
  lastName: optional(Joi.string().trim().max(100)),
  phone: Joi.string().trim().max(20).required(),
  email: optional(Joi.string().trim().lowercase().email().max(150)),
  designation: optional(Joi.string().trim().max(100)), // null keeps the current designation
});

// An explicit NULL would bypass the SP's default, so create sends it from here.
const createSchema = updateSchema.keys({
  designation: Joi.string().trim().max(100).default("System Administrator"),
});

// The profile always belongs to the signed-in SuperAdmin; the user id comes from the token, never the body.
const create = asyncHandler(async (req, res) => {
  const data = await service.create(req.user.id, req.body);
  return success(res, { data, message: data.Message, status: 201 });
});

const get = asyncHandler(async (req, res) => {
  const data = await service.get(req.user.id);
  return success(res, { data, message: data.Message });
});

const update = asyncHandler(async (req, res) => {
  const data = await service.update(req.user.id, req.body);
  return success(res, { data, message: data.Message });
});

// GET /superadmin/search?search=ravi&page=1&pageSize=10  (SuperAdmin only)
// One call, five lists: users, patients, doctors, pharmacists, appointments. Each is searched over ALL its rows,
// then paged on its own, so every section has its own { data, meta } exactly like the single-list endpoints.
// No search = page 1 of everything (handy for a dashboard).
// ponytail: runs the 5 existing list procedures in parallel and searches in Node (utils/paginate.js), same ceiling as
// the single lists. Patients are the basic list rows (name, phone, email, MRN...), not the full-profile enrichment
// /superadmin/patients does on search, so that this call stays a handful of queries instead of one per patient.
const searchSchema = Joi.object({
  search: Joi.string().trim().max(100).empty(""),
  ...PAGE_KEYS,
});

const search = asyncHandler(async (req, res) => {
  const id = req.user.id;
  const [u, pa, d, ph, ap] = await Promise.all([
    users.list(id, { roleName: null, isActive: null }),
    adminViews.list("patient", id),
    doctors.list(),
    pharmacists.list(id),
    appointments.list(id, {}),
  ]);
  const page = (rows) => listPage(rows, req.query);
  const data = { users: page(u), patients: page(pa), doctors: page(d), pharmacists: page(ph), appointments: page(ap) };
  const total = Object.values(data).reduce((sum, s) => sum + s.meta.total, 0);
  return success(res, { data, message: `${total} result(s) found.` });
});

module.exports = { create, get, update, search, schemas: { createSchema, updateSchema, searchSchema } };
