const { Router } = require("express");
const controller = require("./auth.controller");
const { validate } = require("../../middleware/validation.middleware");

const router = Router();
router.post("/login", validate(controller.schemas.loginSchema), controller.login); // SuperAdmin and Admin only (no role picker); other roles use their own module login

module.exports = router;
