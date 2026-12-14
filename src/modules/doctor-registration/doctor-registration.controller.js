const Joi = require("joi");
const service = require("./doctor-registration.service");
const { success } = require("../../utils/response");
const { asyncHandler } = require("../../middleware/error.middleware");
const { dateParam } = require("../../utils/date");
const { createAccountSchema } = require("../accounts/accounts.controller").schemas;
const rules = require("../../utils/rules");

const optional = (schema) => schema.allow(null, "").empty("").default(null);
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const time = Joi.string().pattern(/^([01]\d|2[0-3]):[0-5]\d$/).messages({ "string.pattern.base": "{#label} must be HH:mm (24-hour)." });

// The form's doctor details. Lengths mirror the usp_Doctor_* parameters.
const profileFields = {
  firstName: rules.personName(50).required(),
  lastName: optional(rules.personName(50)),
  gender: Joi.string().valid("Male", "Female", "Other").required(),
  departmentId: Joi.number().integer().positive().required(), // the doctor's department (@DepartmentId; was the specialization text)
  yearsOfExperience: Joi.number().integer().min(0).max(70).required(),
  qualificationDegree: Joi.string().trim().max(255).required(),
  phone: rules.phone.required(),
  email: Joi.string().trim().lowercase().email().max(150).required(),
  consultationFee: Joi.number().min(0).max(100000).precision(2).required(),
  availableDays: Joi.array().items(Joi.string().valid(...DAYS)).unique().default([]), // ["Mon","Tue",...]
  opdStartTime: optional(time), // "09:00"
  opdEndTime: optional(time), // "14:00"
  opdCabin: optional(Joi.string().trim().max(50)),
  dutyStatus: optional(Joi.string().valid("On Duty", "Available", "In Surgery", "Off Duty")), // the Doctors table only accepts these
  registrationNumber: optional(Joi.string().trim().max(50)),
  dateOfJoining: optional(dateParam), // DD/MM/YYYY or YYYY-MM-DD; only usp_Doctor_CreateProfile / UpdateProfile take it
  endOfWorkingDate: optional(dateParam), // same
  doctorCode: optional(Joi.string().trim().max(50)), // generated on registration when omitted; kept as-is on update when omitted
};

// The database stores days as text ("Mon,Tue,Wed") and calls the degree @Qualification; the OPD times go through as they are.
const toDb = ({ availableDays, qualificationDegree, ...rest }) => ({
  ...rest,
  qualification: qualificationDegree,
  availableDays: availableDays.length ? availableDays.join(",") : null,
});
const endAfterStart = (v, helpers) => {
  if (v.opdStartTime && v.opdEndTime && v.opdEndTime <= v.opdStartTime) return helpers.message("opdEndTime must be after opdStartTime.");
  if (v.dateOfJoining && v.endOfWorkingDate && v.endOfWorkingDate < v.dateOfJoining) return helpers.message("endOfWorkingDate can't be before dateOfJoining.");
  return v;
};

const profileSchema = Joi.object(profileFields).custom(endAfterStart);
const registerSchema = Joi.object({
  ...profileFields,
  username: createAccountSchema.extract("username"),
  password: createAccountSchema.extract("password"),
}).custom(endAfterStart);

// SuperAdmin only; their id comes from the token and is recorded as the creator.
const register = asyncHandler(async (req, res) => {
  const { username, password, ...profile } = req.body;
  const data = await service.register(req.user.id, { username, password, ...toDb(profile) });
  return success(res, { data, message: data?.Message || "Doctor registered.", status: 201 });
});

// The signed-in doctor's own profile; the user id comes from the token, never the body.
const getOwn = asyncHandler(async (req, res) => {
  const data = await service.getOwn(req.user.id);
  return success(res, { data, message: data.Message || "OK" });
});

const updateOwn = asyncHandler(async (req, res) => {
  const data = await service.updateOwn(req.user.id, toDb(req.body));
  return success(res, { data, message: data?.Message || "Doctor profile updated." });
});

module.exports = { register, getOwn, updateOwn, schemas: { registerSchema, profileSchema, toDb } };
