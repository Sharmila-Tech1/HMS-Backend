const { Router } = require("express");
const controller = require("./pharmacy-purchase-orders.controller");
const { requireTokenRole } = require("../../middleware/auth.middleware");
const { validate } = require("../../middleware/validation.middleware");

const s = controller.schemas;
const query = (schema) => validate(schema, { source: "query" });
const byId = validate(s.idParamSchema, { source: "params" });

// /pharmacy-purchase-orders: Pharmacist, Admin, SuperAdmin (the procedures check the same roles).
const router = Router();
router.use(requireTokenRole("Pharmacist", "Admin", "SuperAdmin"));

router.get("/", query(s.listQuerySchema), controller.list);
router.post("/", validate(s.createSchema), controller.create);
router.get("/medicines", controller.medicines); // create-order medicine picker
router.get("/recent-receipts", query(s.recentReceiptsQuerySchema), controller.recentReceipts);
router.get("/:id", byId, controller.getById);
router.patch("/:id/status", byId, validate(s.statusSchema), controller.updateStatus);
router.post("/:id/receive", byId, validate(s.receiveSchema), controller.receive);

module.exports = router;
