const Joi = require("joi");
const service = require("./patient-appointments.service");
const doctorProfiles = require("../doctor-profiles/doctor-profile.service");
const config = require("../../config/env");
const { paginate } = require("../../utils/paginate");
const { success } = require("../../utils/response");
const { asyncHandler } = require("../../middleware/error.middleware");

// Values the Appointments table accepts (CK_Appointments_Type). The portal and SuperAdmin booking procedures take it; the landing page is always OPD.
const APPOINTMENT_TYPES = ["OPD", "Follow Up", "Video Consultation", "Emergency"];
const appointmentType = Joi.string().valid(...APPOINTMENT_TYPES).default("OPD");

const slotSchema = Joi.object({
  doctorId: Joi.number().integer().positive().required(),
  // Local hospital time, no timezone: "2026-10-20T10:30". Sent to SQL as ISO 8601 with seconds.
  // The procedure itself rejects past times (by the database server's clock) and double bookings.
  appointmentDateTime: Joi.string().pattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/).required()
    .custom((value) => (value.length === 16 ? `${value}:00` : value))
    .messages({ "string.pattern.base": "appointmentDateTime must look like 2026-10-20T10:30." }),
  reason: Joi.string().trim().max(500).allow(null, "").default(null),
});
// departmentId: new optional @DepartmentId of sp_BookAppointment (the doctor's department id from the doctor list).
const departmentId = Joi.number().integer().positive().allow(null).default(null);
const bookSchema = slotSchema.keys({ appointmentType, departmentId });
// Same field rules as patient registration + the normal booking fields. Email is optional: the procedure finds an
// existing patient by email, or by phone + date of birth.
const { profileSchema } = require("../patient-profile/patient-profile.controller").schemas;
const landingBookSchema = slotSchema.keys({
  departmentId, // @DepartmentId of sp_BookAppointmentFromLandingPage (the chosen doctor's department)
  fullName: Joi.string().trim().max(150).required(), // landing-page SP takes one @FullName
  email: Joi.string().trim().lowercase().email().max(150).allow(null, "").empty("").default(null),
  phone: profileSchema.extract("phone"),
  dateOfBirth: profileSchema.extract("dateOfBirth"),
  gender: profileSchema.extract("gender"),
});
const rescheduleSchema = Joi.object({ newAppointmentDateTime: slotSchema.extract("appointmentDateTime").required() });
const doctorsQuerySchema = Joi.object({
  specialization: Joi.string().trim().max(100).allow("").default(""),
  page: Joi.number().integer().min(1).default(1),
  pageSize: Joi.number().integer().min(1).max(100).default(10),
});
const landingDoctorsQuerySchema = Joi.object({ specialization: Joi.string().trim().max(100).allow("").default("") });
const idParamSchema = Joi.object({ id: Joi.number().integer().positive().required() });

// The patient is always the token's user; ids in the body are ignored.
const book = asyncHandler(async (req, res) => {
  const data = await service.book(req.user.id, req.body);
  return success(res, { data, message: data?.Message || "Appointment booked.", status: 201 });
});

const list = asyncHandler(async (req, res) => {
  const { data, meta } = paginate(await service.list(req.user.id), req.query);
  return success(res, { data, meta, message: `${meta.total} appointment(s) found.` });
});

const cancel = asyncHandler(async (req, res) => {
  const data = await service.cancel(req.user.id, req.params.id);
  return success(res, { data, message: data?.Message || "Appointment cancelled." });
});

const reschedule = asyncHandler(async (req, res) => {
  const data = await service.reschedule(req.user.id, req.params.id, req.body.newAppointmentDateTime);
  return success(res, { data, message: data.Message });
});

// usp_Doctor_GetAllDoctors only answers staff, so the doctor lists run as the configured staff user (SERVICE_USER_ID).
// Patients only get doctorProfiles.patientView(): never the doctor's email, phone, username, user id or registration number.
const asker = (req) => config.serviceUserId ?? req.user.id;
const isAll = (s) => !s || s.toLowerCase() === "all";

const doctorSpecializations = asyncHandler(async (req, res) => {
  const data = await doctorProfiles.specializations(asker(req));
  return success(res, { data, message: `${data.length} specialization(s) found.` });
});

const doctors = asyncHandler(async (req, res) => {
  const { specialization } = req.query;
  const all = await doctorProfiles.bySpecialization(asker(req), isAll(specialization) ? null : specialization);
  const { data, meta } = paginate(all.map(doctorProfiles.patientView), req.query);
  return success(res, { data, meta, message: `${meta.total} doctor(s) found.` });
});

const landingDoctors = asyncHandler(async (req, res) => {
  const data = await service.landingDoctors(req.query.specialization);
  return success(res, { data, message: `${data.length} doctor(s) found.` });
});

const bookFromLandingPage = asyncHandler(async (req, res) => {
  const data = await service.bookFromLandingPage(req.body);
  return success(res, { data, message: data?.Message || "Appointment booked.", status: 201 });
});

module.exports = { book, list, cancel, reschedule, doctorSpecializations, doctors, landingDoctors, bookFromLandingPage, schemas: { rescheduleSchema, doctorsQuerySchema, landingDoctorsQuerySchema, departmentId, bookSchema, landingBookSchema, idParamSchema, appointmentType } };
