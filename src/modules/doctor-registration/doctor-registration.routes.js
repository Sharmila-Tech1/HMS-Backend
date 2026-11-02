const { Router } = require("express");
const controller = require("./doctor-registration.controller");
const { requireTokenRole } = require("../../middleware/auth.middleware");
const { validate } = require("../../middleware/validation.middleware");

const { registerSchema, profileSchema } = controller.schemas;

// POST /doctor-auth/register: SuperAdmin registers a doctor (login account + doctor profile, one call).
const registerRouter = Router();
registerRouter.post("/register", requireTokenRole("SuperAdmin"), validate(registerSchema), controller.register);

// /doctor-profile: the signed-in doctor views and updates their own profile.
const selfRouter = Router();
selfRouter.use(requireTokenRole("Doctor"));
selfRouter.get("/", controller.getOwn);
selfRouter.put("/", validate(profileSchema), controller.updateOwn);

module.exports = { registerRouter, selfRouter };
