const { Router } = require("express");
const controller = require("./patient-registration.controller");
const { requireTokenRole } = require("../../middleware/auth.middleware");
const { validate } = require("../../middleware/validation.middleware");

// POST /patient-auth/register: ONE registration endpoint for everyone.
//  - no Authorization header  -> patient self-signup from the landing page
//  - a SuperAdmin or Admin Bearer token -> staff registering a patient from their portal (req.user is set)
//  - any other token (expired, Doctor, Pharmacist, Patient) -> 401 / 403, never silently treated as self-signup
// ponytail: the token doesn't change what's saved yet; pass req.user.id as @CreatedByUserId once sp_RegisterPatient has it.
const staffIfToken = (req, res, next) =>
  req.headers.authorization ? requireTokenRole("SuperAdmin", "Admin")(req, res, next) : next();

const router = Router();
router.post("/register", staffIfToken, validate(controller.schemas.registerSchema), controller.register);

module.exports = router;
