const { Router } = require("express");
const controller = require("./pharmacy-inventory.controller");
const { requireTokenRole } = require("../../middleware/auth.middleware");
const { validate } = require("../../middleware/validation.middleware");

const s = controller.schemas;
const query = (schema) => validate(schema, { source: "query" });
const byId = validate(s.idParamSchema, { source: "params" });

// /pharmacy-inventory: Pharmacist, Admin, SuperAdmin (same roles the procedures allow).
// The guard matters most for /storage-locations and /summary, whose procedures take no user id.(old one)
// Pharmacy Inventory routes are restricted to Pharmacist, Admin, and SuperAdmin.
// Controllers pass the authenticated user ID to stored procedures.
const router = Router();
router.use(requireTokenRole("Pharmacist", "Admin", "SuperAdmin"));

// Lookups for the filters and the Add / Edit forms (categories and suppliers are sent back by id)
router.get("/categories", query(s.categoriesQuerySchema), controller.categories);
router.get("/suppliers", query(s.suppliersQuerySchema), controller.suppliers);
router.post("/categories", validate(s.createCategorySchema), controller.createCategory); // "+ Add new" category
router.post("/suppliers", validate(s.createSupplierSchema), controller.createSupplier); // "+ Add new" supplier
router.get("/dosage-forms", controller.dosageForms);
router.post("/dosage-forms", validate(s.createDosageFormSchema), controller.createDosageForm); // "+ Add new" form
router.get("/storage-locations", controller.storageLocations);
router.get("/summary", controller.summary);

// Medicines
router.get("/medicines", query(s.medicinesQuerySchema), controller.medicines);
router.post("/medicines", validate(s.createSchema), controller.createMedicine);
router.get("/medicines/:id", byId, controller.medicineById);
router.put("/medicines/:id", byId, validate(s.updateSchema), controller.updateMedicine);
router.post("/medicines/:id/adjust-stock", byId, validate(s.adjustSchema), controller.adjustStock);

// Batches (Expiry Tracking) and movement history (Stock Movements)
router.get("/batches", query(s.batchesQuerySchema), controller.batches);
router.get("/stock-movements", query(s.stockMovementsQuerySchema), controller.stockMovements);

// Audit entries the save procedures don't write themselves
router.post("/activity", validate(s.activitySchema), controller.logActivity);

module.exports = router;
