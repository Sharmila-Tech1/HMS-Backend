const Joi = require("joi");
const service = require("./doctor-profile.service");
const { listPage, paginate, PAGE_KEYS } = require("../../utils/paginate");
const { success } = require("../../utils/response");
const { asyncHandler } = require("../../middleware/error.middleware");
const { byIdOrUsername } = require("../../utils/lookup");

// Same fields and rules as the registration form (sp_Doctor_UpdateProfile takes every one of them).
const { profileSchema, toDb } = require("../doctor-registration/doctor-registration.controller").schemas;

const list = asyncHandler(async (req, res) => success(res, listPage(await service.list(), req.query)));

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

const specializations = asyncHandler(async (req, res) => {
  const data = await service.specializations();
  return success(res, { data, message: `${data.length} specialization(s) found.` });
});

const doctorsBySpecialization = asyncHandler(async (req, res) => {
  const { data, meta } = paginate(await service.bySpecialization(req.query.specialization), req.query);
  return success(res, { data, meta, message: `${meta.total} doctor(s) found.` });
});

module.exports = {
  list, getOne, update, remove, specializations, doctorsBySpecialization,
  schemas: { profileSchema, updateSchema: profileSchema, doctorsQuerySchema },
};
