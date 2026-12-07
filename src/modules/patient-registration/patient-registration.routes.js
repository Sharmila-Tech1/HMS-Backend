const { registrationSourceLimiter,staffRegistrationLimiter } = require("../../middleware/rate-limit.middleware");
const { Router } = require("express");
const controller = require("./patient-registration.controller");
const { requireTokenRole } = require("../../middleware/auth.middleware");
const { validate } = require("../../middleware/validation.middleware");

// POST /patient-auth/register: ONE registration endpoint for everyone.
//  - no Authorization header  -> patient self-signup from the landing page
//  - a SuperAdmin or Admin Bearer token -> staff registering a patient from their portal (req.user is set)
//  - any other token (expired, Doctor, Pharmacist, Patient) -> 401 / 403, never silently treated as self-signup
// The staff user's id goes to sp_RegisterPatient as @CreatedByUserId; no token -> NULL (self-signup).
const staffIfToken = (req, res, next) =>
  req.headers.authorization ? requireTokenRole("SuperAdmin", "Admin")(req, res, next) : next();

const limitRegistration = (req, res, next) => {
  const limiter = req.user
    ? staffRegistrationLimiter
    : registrationSourceLimiter;

  return limiter(req, res, next);
};

const router = Router();

router.post(
  "/register",
  staffIfToken,
  limitRegistration,
  validate(controller.schemas.registerSchema),
  controller.register
);

// (old router)
// router.post("/register", registrationSourceLimiter, staffIfToken, validate(controller.schemas.registerSchema), controller.register);

// GET /patient-auth/username-available?username=ravi01 -> { available: true|false }. Public (landing page signup).
// ponytail: no rate limit; add express-rate-limit here if someone starts probing usernames.
router.get("/username-available", validate(controller.schemas.usernameQuerySchema, { source: "query" }), controller.usernameAvailable);

// GET /patient-auth/patient-exists?firstName=Ravi&lastName=Kumar&phone=9876543210 -> { exists: true|false }. Public, like username-available.
router.get("/patient-exists", validate(controller.schemas.patientQuerySchema, { source: "query" }), controller.patientExists);

module.exports = router;