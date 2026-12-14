const Joi = require("joi");
const service = require("./patient-appointments.service");
const doctorProfiles = require("../doctor-profiles/doctor-profile.service");
const availability = require("../doctor-availability/doctor-availability.service");
const { paginate } = require("../../utils/paginate");
const { success } = require("../../utils/response");
const { asyncHandler } = require("../../middleware/error.middleware");
const rules = require("../../utils/rules");

// Values the Appointments table accepts (CK_Appointments_Type). The portal and SuperAdmin booking procedures take it; the landing page is always OPD.
const APPOINTMENT_TYPES = ["OPD", "Follow Up", "Video Consultation", "Emergency"];
const appointmentType = Joi.string().valid(...APPOINTMENT_TYPES).default("OPD");

const slotSchema = Joi.object({
  doctorId: Joi.number().integer().positive().required(),
  // Local hospital time, no timezone: "2026-10-20T10:30". Sent to SQL as ISO 8601 with seconds.
  // The procedure itself rejects past times (by the database server's clock) and double bookings.
  appointmentDateTime: Joi.string().pattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/).required()
    .custom((value, helpers) => {
      // the pattern only checks the shape: 2026-13-45T99:99 must still be refused
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(value)) return value; // wrong shape: the pattern error already says so
      const [y, m, d, h, mi, s = 0] = value.split(/[-T:]/).map(Number);
      const real = new Date(Date.UTC(y, m - 1, d));
      if (real.getUTCFullYear() !== y || real.getUTCMonth() !== m - 1 || real.getUTCDate() !== d || h > 23 || mi > 59 || s > 59) {
        return helpers.message("appointmentDateTime must be a real date and time.");
      }
      // hospital time (IST): not in the past, and not more than a year ahead
      const nowIst = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 16);
      const limit = new Date(Date.now() + (330 + 365 * 1440) * 60000).toISOString().slice(0, 16);
      if (value.slice(0, 16) < nowIst) return helpers.message("appointmentDateTime can't be in the past.");
      if (value.slice(0, 16) > limit) return helpers.message("appointmentDateTime can't be more than 1 year ahead.");
      return value.length === 16 ? `${value}:00` : value;
    })
    .messages({ "string.pattern.base": "appointmentDateTime must look like 2026-10-20T10:30." }),
  reason: rules.plain(500).allow(null, "").default(null),
});
// departmentId: new optional @DepartmentId of sp_BookAppointment (the doctor's department id from the doctor list).
const departmentId = Joi.number().integer().positive().allow(null).default(null);
const bookSchema = slotSchema.keys({ appointmentType, departmentId });
// Same field rules as patient registration + the normal booking fields. Email is optional: the procedure finds an
// existing patient by email, or by phone + date of birth.
const { profileSchema } = require("../patient-profile/patient-profile.controller").schemas;
const landingBookSchema = slotSchema.keys({
  departmentId, // @DepartmentId of sp_BookAppointmentFromLandingPage (the chosen doctor's department)
  fullName: rules.personName(150).required(), // landing-page SP takes one @FullName
  email: Joi.string().trim().lowercase().email().max(150).allow(null, "").empty("").default(null),
  phone: profileSchema.extract("phone"),
  dateOfBirth: profileSchema.extract("dateOfBirth"),
  gender: profileSchema.extract("gender"),
});
const rescheduleSchema = Joi.object({ newAppointmentDateTime: slotSchema.extract("appointmentDateTime").required() });
const departmentFilter = Joi.number().integer().positive().allow("").empty("").default(null);
const doctorsQuerySchema = Joi.object({
  departmentId: departmentFilter,
  page: Joi.number().integer().min(1).default(1),
  pageSize: Joi.number().integer().min(1).max(100).default(10),
});
const landingDoctorsQuerySchema = Joi.object({ departmentId: departmentFilter });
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

// The doctor lists read usp_Doctor_GetPublicDoctors (null asker), which has no contact details; patientView() is a second filter.
const asker = () => null;

const doctorDepartments = asyncHandler(async (req, res) => {
  const data = await doctorProfiles.departments(asker(req));
  return success(res, { data, message: `${data.length} department(s) found.` });
});

const doctors = asyncHandler(async (req, res) => {
  const all = await doctorProfiles.byDepartment(asker(req), req.query.departmentId);
  const { data, meta } = paginate(all.map(doctorProfiles.patientView), req.query);
  return success(res, { data, meta, message: `${meta.total} doctor(s) found.` });
});

const landingDoctors = asyncHandler(async (req, res) => {
  const data = await service.landingDoctors(req.query.departmentId);
  return success(res, { data, message: `${data.length} doctor(s) found.` });
});

// Public slots for the landing page: the same data as GET /doctor-availability/:doctorId/slots, but only SlotTime and SlotStatus are ever returned.
const landingSlots = asyncHandler(async (req, res) => {
  const rows = await availability.slots(req.params.doctorId, req.query.date);
  const data = rows.map(({ SlotTime, SlotStatus }) => ({ SlotTime, SlotStatus }));
  return success(res, { data, message: `${data.length} slot(s) found.` });
});

const bookFromLandingPage = asyncHandler(async (req, res) => {
  const data = await service.bookFromLandingPage(req.body);
  return success(res, { data, message: data?.Message || "Appointment booked.", status: 201 });
});

module.exports = { book, list, cancel, reschedule, doctorDepartments, doctors, landingDoctors, landingSlots, bookFromLandingPage, schemas: { rescheduleSchema, doctorsQuerySchema, landingDoctorsQuerySchema, departmentId, bookSchema, landingBookSchema, idParamSchema, appointmentType } };
