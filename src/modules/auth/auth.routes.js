const { loginSourceLimiter } = require("../../middleware/rate-limit.middleware");
const { Router } = require("express");
const controller = require("./auth.controller");
const { validate } = require("../../middleware/validation.middleware");

const router = Router();
router.post("/login", loginSourceLimiter, validate(controller.schemas.loginSchema), controller.login); // any role, no role picker
router.post("/superadmin-login", loginSourceLimiter, validate(controller.schemas.loginSchema), controller.superAdminLogin);
router.post("/admin-login", loginSourceLimiter, validate(controller.schemas.loginSchema), controller.adminLogin);

module.exports = router;