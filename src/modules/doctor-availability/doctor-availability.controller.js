const Joi = require("joi");
const service = require("./doctor-availability.service");
const { success } = require("../../utils/response");
const { dateParam } = require("../../utils/date");
const { asyncHandler } = require("../../middleware/error.middleware");

const time = Joi.string().pattern(/^([01]\d|2[0-3]):[0-5]\d$/).messages({ "string.pattern.base": "{#label} must be HH:mm (24-hour)." });

// The procedures check end > start, overlaps and a non-negative fee; this catches bad input before the database.
// Update (PUT) changes ONE day's row.
const slotSchema = Joi.object({
  dayOfWeek: Joi.string().valid(...service.DAY_ORDER).required(),
  startTime: time.required(),
  endTime: time.required(),
  consultationFee: Joi.number().min(0).precision(2).required(),
});
// Create (POST) sets up a doctor's whole week once: same hours for every day in "days" (full names; omit = Monday..Saturday).
// The procedure does not validate day names, so they are checked here.
const createSchema = Joi.object({
  doctorId: Joi.number().integer().positive().required(),
  days: Joi.array().items(Joi.string().valid(...service.DAY_ORDER)).unique().min(1),
  dayOfWeek: Joi.string().valid(...service.DAY_ORDER), // one day only (Manage Schedule adds a day at a time); same as days: [dayOfWeek]
  startTime: time.required(),
  endTime: time.required(),
  consultationFee: Joi.number().min(0).precision(2).default(0),
}).oxor("days", "dayOfWeek");
const doctorIdParamSchema = Joi.object({ doctorId: Joi.number().integer().positive().required() });
const idParamSchema = Joi.object({ id: Joi.number().integer().positive().required() });

const slotsQuerySchema = Joi.object({ date: dateParam.required() });

const list = asyncHandler(async (req, res) => {
  const data = await service.list(req.params.doctorId);
  return success(res, { data, message: `${data.length} availability slot(s) found.` });
});

const slots = asyncHandler(async (req, res) => {
  const data = await service.slots(req.params.doctorId, req.query.date);
  return success(res, { data, message: `${data.length} slot(s) found.` });
});

const create = asyncHandler(async (req, res) => {
  const data = await service.create(req.user.id, req.body);
  return success(res, { data, message: data?.Message || "Availability created.", status: 201 });
});

const update = asyncHandler(async (req, res) => {
  const data = await service.update(req.user.id, req.params.id, req.body);
  return success(res, { data, message: data?.Message || "Availability updated." });
});

const remove = asyncHandler(async (req, res) => {
  const data = await service.remove(req.user.id, req.params.id);
  return success(res, { data, message: data?.Message || "Availability deleted." });
});

module.exports = { list, slots, create, update, remove, schemas: { slotsQuerySchema, slotSchema, createSchema, doctorIdParamSchema, idParamSchema } };
