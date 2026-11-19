const { Router } = require("express");
const controller = require("./pharmacy-expiry.controller");
const { requireTokenRole } = require("../../middleware/auth.middleware");
const { validate } = require("../../middleware/validation.middleware");

const s = controller.schemas;
const query = (schema) => validate(schema, { source: "query" });

// /pharmacy-expiry: Pharmacist, Admin, SuperAdmin (same roles as the other pharmacy procedures).
const router = Router();
router.use(requireTokenRole("Pharmacist", "Admin", "SuperAdmin"));

router.get("/batches", query(s.batchesQuerySchema), controller.expiringBatches);
router.get("/returns", query(s.returnsQuerySchema), controller.supplierReturns);
router.post("/returns", validate(s.createReturnSchema), controller.createReturn);
router.patch("/returns/:id/status", validate(s.idParamSchema, { source: "params" }), validate(s.statusSchema), controller.updateReturnStatus);

module.exports = router;
