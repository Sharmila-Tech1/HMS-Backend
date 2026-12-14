const { Router } = require("express");
const controller = require("./pharmacy-reports.controller");
const { requireTokenRole } = require("../../middleware/auth.middleware");
const { validate } = require("../../middleware/validation.middleware");

// /pharmacy-reports: Pharmacist, Admin, SuperAdmin (the procedures check the same roles). Read-only.
const router = Router();
router.use(requireTokenRole("Pharmacist", "Admin", "SuperAdmin"));
const query = (schema) => validate(schema, { source: "query" });
const { rangeQuerySchema, topQuerySchema, spendingQuerySchema } = controller.schemas;

router.get("/summary", query(rangeQuerySchema), controller.summary);
router.get("/dispensing-trend", query(rangeQuerySchema), controller.dispensingTrend);
router.get("/purchase-spending", query(spendingQuerySchema), controller.purchaseSpending);
router.get("/top-medicines", query(topQuerySchema), controller.topMedicines);
router.get(["/stock-movement", "/stock-movements"], query(rangeQuerySchema), controller.stockMovements); // both spellings

module.exports = router;
