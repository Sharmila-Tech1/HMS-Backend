const Joi = require("joi");
const service = require("./doctor-profile.service");
const { listPage, paginate, PAGE_KEYS } = require("../../utils/paginate");
const { success } = require("../../utils/response");
const { asyncHandler } = require("../../middleware/error.middleware");
const { byIdOrUsername } = require("../../utils/lookup");

// Same fields and rules as the registration form (usp_Doctor_UpdateProfile takes every one of them).
const { profileSchema, toDb } = require("../doctor-registration/doctor-registration.controller").schemas;
const rules = require("../../utils/rules");

// Profile for an existing Doctor-role user: identify them by userId or username.
const createSchema = profileSchema.keys({
  userId: Joi.number().integer().positive(),
  username: rules.username,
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

// Form dropdowns: Department, then Attending Doctor for the chosen department.
const doctorsQuerySchema = Joi.object({ departmentId: Joi.number().integer().positive(), ...PAGE_KEYS });

// Patients may call the dropdown lookups: they read the public doctor list (null asker); staff read the full list as themselves.
const asker = (req) => (req.user.roleName === "Patient" ? null : req.user.id);

const departments = asyncHandler(async (req, res) => {
  const data = await service.departments(asker(req));
  return success(res, { data, message: `${data.length} department(s) found.` });
});

const doctorsByDepartment = asyncHandler(async (req, res) => {
  const found = await service.byDepartment(asker(req), req.query.departmentId);
  const { data, meta } = paginate(req.user.roleName === "Patient" ? found.map(service.patientView) : found, req.query);
  return success(res, { data, meta, message: `${meta.total} doctor(s) found.` });
});

module.exports = {
  list, getOne, create, update, remove, departments, doctorsByDepartment,
  schemas: { profileSchema, updateSchema: profileSchema, createSchema, doctorsQuerySchema },
};
