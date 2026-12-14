const { bookingSourceLimiter } = require("../../middleware/rate-limit.middleware");
const { Router } = require("express");
const controller = require("./patient-appointments.controller");
const { requireTokenRole } = require("../../middleware/auth.middleware");
const { pageable } = require("../../utils/paginate");
const { validate } = require("../../middleware/validation.middleware");
const { rateLimit } = require("../../middleware/rate-limit.middleware");

const { bookSchema, landingBookSchema, idParamSchema, rescheduleSchema, doctorsQuerySchema, landingDoctorsQuerySchema } = controller.schemas;
const slotIdSchemas = require("../doctor-availability/doctor-availability.controller").schemas;
const router = Router();

// Public (no token): must stay above the Patient-only guard below.
router.post("/book-from-landing", bookingSourceLimiter, validate(landingBookSchema), controller.bookFromLandingPage);

// Public doctor names for the landing page (id, name, speciality only).
router.get("/landing-doctors", validate(landingDoctorsQuerySchema, { source: "query" }), controller.landingDoctors);

// Public free/booked slots of one doctor on one date (SlotTime + SlotStatus only). The token-protected GET /doctor-availability/:doctorId/slots stays as it is.
router.get("/landing-doctors/:doctorId/slots", validate(slotIdSchemas.doctorIdParamSchema, { source: "params" }), validate(slotIdSchemas.slotsQuerySchema, { source: "query" }), controller.landingSlots);

router.use(requireTokenRole("Patient"));

// Patient's booking screen: speciality dropdown, then doctors (10 per page). Booking itself is POST / below.
router.get("/doctors/departments", controller.doctorDepartments);
router.get("/doctors", validate(doctorsQuerySchema, { source: "query" }), controller.doctors);

router.post("/", validate(bookSchema), controller.book);
router.get("/", pageable, controller.list);
router.patch("/:id/cancel", validate(idParamSchema, { source: "params" }), controller.cancel);
router.patch("/:id/reschedule", validate(idParamSchema, { source: "params" }), validate(rescheduleSchema), controller.reschedule);

module.exports = router;