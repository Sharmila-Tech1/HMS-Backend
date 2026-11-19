const { Router } = require("express");
const controller = require("./pharmacy-stock-alerts.controller");
const { requireTokenRole } = require("../../middleware/auth.middleware");
const { validate } = require("../../middleware/validation.middleware");

// /pharmacy-stock-alerts: Pharmacist, Admin, SuperAdmin (the procedures check the same roles).
const router = Router();
router.use(requireTokenRole("Pharmacist", "Admin", "SuperAdmin"));

router.get("/", validate(controller.schemas.listQuerySchema, { source: "query" }), controller.list);
router.put("/review", validate(controller.schemas.reviewSchema), controller.setReview); // Mark Reviewed / Undo

module.exports = router;
