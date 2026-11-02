const { Router } = require("express");
const controller = require("./patient-appointments.controller");
const { requireTokenRole } = require("../../middleware/auth.middleware");
const { pageable } = require("../../utils/paginate");
const { validate } = require("../../middleware/validation.middleware");

const { bookSchema, landingBookSchema, idParamSchema } = controller.schemas;
const router = Router();

// Public (no token): must stay above the Patient-only guard below.
// ponytail: no rate limit, same as /patient-auth/register; add express-rate-limit here if bots start spamming bookings.
router.post("/book-from-landing", validate(landingBookSchema), controller.bookFromLandingPage);

router.use(requireTokenRole("Patient"));

router.post("/", validate(bookSchema), controller.book);
router.get("/", pageable, controller.list);
router.patch("/:id/cancel", validate(idParamSchema, { source: "params" }), controller.cancel);

module.exports = router;
