const Joi = require("joi");
const service = require("./superadmin-appointments.service");
const { success } = require("../../utils/response");
const { listPage, LIST_KEYS } = require("../../utils/paginate");
const { dateParam } = require("../../utils/date");
const { asyncHandler } = require("../../middleware/error.middleware");
const patientAppointments = require("../patient-appointments/patient-appointments.controller");

// Same "2026-10-20T10:30" local-time rule the patient booking uses.
const dateTime = patientAppointments.schemas.bookSchema.extract("appointmentDateTime");
const id = Joi.number().integer().positive();
const date = dateParam; // DD/MM/YYYY or YYYY-MM-DD, passed on as YYYY-MM-DD
// The values the Appointments table and the status procedures accept (CK_Appointments_Status).
const STATUSES = ["Scheduled", "Booked", "In Consultation", "Completed", "Cancelled", "NoShow", "Rescheduled"];
const status = Joi.string().valid(...STATUSES);

const listQuerySchema = Joi.object({
  fromDate: date,
  toDate: date,
  doctorId: id.default(null),
  patientId: id.default(null),
  status: status.default(null),
  ...LIST_KEYS, // ?search= covers all appointments (patient, doctor, phone...), before paging
}).custom((q, helpers) => (q.fromDate && q.toDate && q.toDate < q.fromDate ? helpers.error("date.min") : q))
  .messages({ "date.min": "toDate can't be before fromDate." });
const idParamSchema = Joi.object({ id: id.required() });
const bookSchema = Joi.object({
  doctorId: id.required(),
  patientId: id.required(),
  appointmentDateTime: dateTime.required(),
  appointmentType: patientAppointments.schemas.appointmentType,
  departmentId: patientAppointments.schemas.departmentId, // @DepartmentId of sp_SuperAdmin_BookAppointment
  reason: Joi.string().trim().max(500).allow(null, "").default(null),
});
const statusSchema = Joi.object({ status: status.required() });
const rescheduleSchema = patientAppointments.schemas.rescheduleSchema; // { newAppointmentDateTime }

const reply = (res, data, fallback, status = 200) => success(res, { data, message: data?.Message || fallback, status });

const list = asyncHandler(async (req, res) => {
  const { data, meta } = listPage(await service.list(req.user.id, req.query), req.query);
  return success(res, { data, meta, message: `${meta.total} appointment(s) found.` });
});

const getOne = asyncHandler(async (req, res) => reply(res, await service.getOne(req.user.id, req.params.id), "OK"));

const book = asyncHandler(async (req, res) => reply(res, await service.book(req.user.id, req.body), "Appointment booked.", 201));

const setStatus = asyncHandler(async (req, res) =>
  reply(res, await service.setStatus(req.user.id, req.params.id, req.body.status), "Appointment status updated."));

const reschedule = asyncHandler(async (req, res) =>
  reply(res, await service.reschedule(req.user.id, req.params.id, req.body.newAppointmentDateTime), "Appointment rescheduled successfully."));

module.exports = { list, getOne, book, setStatus, reschedule, STATUSES, schemas: { listQuerySchema, idParamSchema, bookSchema, statusSchema, rescheduleSchema } };
