const { Router } = require("express");
const controller = require("./pharmacy-activity.controller");
const { requireTokenRole } = require("../../middleware/auth.middleware");
const { validate } = require("../../middleware/validation.middleware");

// /pharmacy-activity: Audit & Compliance and the Dashboard's Recent activity. Pharmacist, Admin, SuperAdmin.
const router = Router();
router.use(requireTokenRole("Pharmacist", "Admin", "SuperAdmin"));

router.get("/", validate(controller.schemas.listQuerySchema, { source: "query" }), controller.list);

module.exports = router;
