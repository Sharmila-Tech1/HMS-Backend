const { Router } = require("express");
const Joi = require("joi");
const { requireTokenRole } = require("../../middleware/auth.middleware");
const { validate } = require("../../middleware/validation.middleware");
const { success } = require("../../utils/response");
const { asyncHandler, ApiError } = require("../../middleware/error.middleware");
const { byIdOrUsername } = require("../../utils/lookup");
const adminProfile = require("../admin-profile/admin-profile.service");
const appointments = require("../patient-appointments/patient-appointments.service");
const superAdmin = require("../superadmin-appointments/superadmin-appointments.controller");
const { bookSchema, listQuerySchema, idParamSchema, rescheduleSchema, statusSchema } = superAdmin.schemas;

// Admin books for a patient. sp_SuperAdmin_BookAppointment is SuperAdmin-only, so this reuses the portal procedure
// sp_BookAppointment, keyed by the patient's login UserId (resolved like PUT /admin-profile/patients/:key).
// ponytail: the portal procedure records source 'Portal' and no booked-by admin; ask the DB team for sp_Admin_BookAppointment if that audit matters.
const router = Router();
router.use(requireTokenRole("Admin"));

// Read side = the SuperAdmin list/get handlers as they are (they pass the token's user id to the procedures).
// The procedures must allow the Admin role too (sp_SuperAdmin_GetAppointments / ...ById check SuperAdmin only today), otherwise this returns 403.
router.get("/", validate(listQuerySchema, { source: "query" }), superAdmin.list);
router.get("/:id", validate(idParamSchema, { source: "params" }), superAdmin.getOne);

// Cancel / Complete = the SuperAdmin handler (sp_UpdateAppointmentStatus accepts Admin and SuperAdmin).
router.patch("/:id/status", validate(idParamSchema, { source: "params" }), validate(statusSchema), superAdmin.setStatus);

// Reschedule = the SuperAdmin handler too (sp_RescheduleAppointment accepts Admin and SuperAdmin).
router.patch("/:id/reschedule", validate(idParamSchema, { source: "params" }), validate(rescheduleSchema), superAdmin.reschedule);

router.post("/", validate(bookSchema), asyncHandler(async (req, res) => {
  const { patientId, ...slot } = req.body;
  const patient = await adminProfile.getOne("patient", req.user.id, byIdOrUsername(String(patientId)));
  if (!patient.UserId) {
    throw new ApiError(400, "This patient has no login account (booked as a guest from the landing page), so Admin can't book for them here.");
  }
  const data = await appointments.book(patient.UserId, slot);
  return success(res, { data, message: data?.Message || "Appointment booked.", status: 201 });
}));

module.exports = router;
