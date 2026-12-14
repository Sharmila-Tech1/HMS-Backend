const { Router } = require("express");
const controller = require("./pharmacy-prescriptions.controller");
const { requireTokenRole } = require("../../middleware/auth.middleware");
const { validate } = require("../../middleware/validation.middleware");

const s = controller.schemas;
const query = (schema) => validate(schema, { source: "query" });
const params = (schema) => validate(schema, { source: "params" });

// /pharmacy-prescriptions: Pharmacist, Admin, SuperAdmin (same roles as the other pharmacy modules).
const router = Router();
router.use(requireTokenRole("Pharmacist", "Admin", "SuperAdmin"));

// Fixed paths before /:id, so "filters" and "summary" are never read as an id.
router.get("/filters", controller.filters);
router.get("/summary", controller.summary);
router.get("/patients/:patientId/history", params(s.patientParamSchema), controller.patientHistory);
router.get("/patients/:patientId/reports", params(s.patientParamSchema), controller.patientReports);

router.get("/", query(s.listQuerySchema), controller.list);
router.get("/:id", params(s.idParamSchema), controller.getById);
router.patch("/:id/status", params(s.idParamSchema), validate(s.statusSchema), controller.setStatus);
router.patch("/:id/priority", params(s.idParamSchema), validate(s.prioritySchema), controller.setPriority);
router.post("/:id/dispense", params(s.idParamSchema), validate(s.dispenseSchema), controller.dispense);

module.exports = router;
