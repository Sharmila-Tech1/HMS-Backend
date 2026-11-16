const Joi = require("joi");
const service = require("./doctor-profile.service");
const { listPage, paginate, PAGE_KEYS } = require("../../utils/paginate");
const { success } = require("../../utils/response");
const { asyncHandler } = require("../../middleware/error.middleware");
const { byIdOrUsername } = require("../../utils/lookup");
const config = require("../../config/env");

// Same fields and rules as the registration form (usp_Doctor_UpdateProfile takes every one of them).
const { profileSchema, toDb } = require("../doctor-registration/doctor-registration.controller").schemas;

// Profile for an existing Doctor-role user: identify them by userId or username.
const createSchema = profileSchema.keys({
  userId: Joi.number().integer().positive(),
  username: Joi.string().trim().min(3).max(50),
}).or("userId", "username");

const list = asyncHandler(async (req, res) => success(res, listPage(await service.list(req.user.id), req.query)));

const create = asyncHandler(async (req, res) => {
  const { userId, username, ...profile } = req.body;
  const data = await service.create(req.user.id, { userId, username, ...toDb(profile) });
  return success(res, { data, message: data?.Message || "Doctor profile created.", status: 201 });
});

const getOne = asyncHandler(async (req, res) =>
  success(res, { data: await service.getOne(req.user.id, byIdOrUsername(req.params.key)) }));

const update = asyncHandler(async (req, res) => {
  const data = await service.update(req.user.id, byIdOrUsername(req.params.key), toDb(req.body));
  return success(res, { data, message: data.Message });
});

const remove = asyncHandler(async (req, res) => {
  const data = await service.remove(req.user.id, byIdOrUsername(req.params.key));
  return success(res, { data, message: data.Message });
});

// Form dropdowns: Department / Speciality, then Attending Doctor for the chosen speciality.
const doctorsQuerySchema = Joi.object({ specialization: Joi.string().trim().max(100), ...PAGE_KEYS });

// Patients may call the dropdown lookups, but the doctor procedure only answers staff: it runs as the configured staff user.
const asker = (req) => (req.user.roleName === "Patient" ? config.serviceUserId ?? req.user.id : req.user.id);

const specializations = asyncHandler(async (req, res) => {
  const data = await service.specializations(asker(req));
  return success(res, { data, message: `${data.length} specialization(s) found.` });
});

const departments = asyncHandler(async (req, res) => {
  const data = await service.departments(asker(req));
  return success(res, { data, message: `${data.length} department(s) found.` });
});

const doctorsBySpecialization = asyncHandler(async (req, res) => {
  const found = await service.bySpecialization(asker(req), req.query.specialization);
  const { data, meta } = paginate(req.user.roleName === "Patient" ? found.map(service.patientView) : found, req.query);
  return success(res, { data, meta, message: `${meta.total} doctor(s) found.` });
});

module.exports = {
  list, getOne, create, update, remove, specializations, departments, doctorsBySpecialization,
  schemas: { profileSchema, updateSchema: profileSchema, createSchema, doctorsQuerySchema },
};
