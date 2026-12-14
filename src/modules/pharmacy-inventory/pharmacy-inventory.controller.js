const Joi = require("joi");
const service = require("./pharmacy-inventory.service");
const { success } = require("../../utils/response");
const { asyncHandler } = require("../../middleware/error.middleware");
const rules = require("../../utils/rules");

// Optional fields default to null because the procedures take every parameter.
// A blank value ("categoryId=" from an "All" filter, "" from an empty input) counts as not sent.
const optional = (schema) => schema.empty("").allow(null).default(null);
const orDefault = (schema, value) => schema.empty("").default(value);
const id = Joi.number().integer().positive();
const text = rules.plain;
const search = optional(text(150));
const date = rules.isoDate;
const money = Joi.number().min(0).max(10000000).precision(2);
const count = Joi.number().integer().min(0).max(1000000);

// Values the procedures accept (same lists as the Inventory page).
const STATUSES = ["In Stock", "Low Stock", "Critical", "Out of Stock", "Expiring Soon", "Expired"];
const ADJUSTMENT_TYPES = ["Damaged", "Expired", "Lost", "Returned", "Correction"];
const MOVEMENT_TYPES = ["Purchase", "Dispense", "Return", "Adjustment"];
const ACTIVITY_TYPES = ["prescription_received", "dispensed", "stock_adjusted", "received", "medicine_created", "po_created",
  "returned", "expiry_alert", "transfer", "medicine_updated", "prescription_status",
  "alert_reviewed", "alert_review_undone"]; // stock alert reviewed / review undone (added in the SP file of 13-Nov-2026)
const RULES = ["Unit", "Pack"];

const idParamSchema = Joi.object({ id: id.required() });
const categoriesQuerySchema = Joi.object({ includeInactive: orDefault(Joi.boolean(), false) });
// sp_GetSuppliers also filters on the suppliers.is_active column.
const suppliersQuerySchema = Joi.object({
  search,
  // Capitalised for the procedure in the service: Joi skips .custom() for values in a .valid() list.
  status: Joi.string().trim().empty("").lowercase().valid("all", "active", "inactive").default("all")
    .messages({ "any.only": "status must be All, Active or Inactive." }),
});

// "+ Add new" category / supplier (fields as the frontend's AddLookupModal / AddSupplierModal send them).
const createCategorySchema = Joi.object({
  categoryName: text(100).required(),
  description: optional(text(500)), // sp_CreateMedicineCategory @Description NVARCHAR(500)
});
// Same rule as the frontend's Add New Form box: letters, spaces, brackets, hyphens. Max 30 although
// sp_CreateDosageForm takes 50: medicines.dosage_form is VARCHAR(30), so a longer form couldn't be used on a medicine.
const createDosageFormSchema = Joi.object({
  dosageForm: Joi.string().trim().max(30).pattern(/^[A-Za-z][A-Za-z ()-]*$/).required()
    .messages({ "string.pattern.base": "dosageForm must use letters only, e.g. Spray." }),
});
const createSupplierSchema = Joi.object({
  supplierName: text(150).required(),
  phone: Joi.string().trim().pattern(/^[0-9+\-\s()]{7,20}$/).required()
    .custom(rules.digitCount(7, 15))
    .messages({ "string.pattern.base": "phone must be 7-20 digits (+, -, spaces and brackets allowed)." }),
  contactPerson: optional(text(100)),
  email: optional(Joi.string().trim().lowercase().email({ tlds: { allow: false } }).max(150)), // any domain ending
  address: optional(text(500)), // sp_CreateSupplier @Address NVARCHAR(500)
});

const medicinesQuerySchema = Joi.object({
  search,
  categoryId: optional(id),
  supplierId: optional(id),
  storageLocation: optional(text(100)),
  status: optional(Joi.string().valid(...STATUSES)),
  sortBy: orDefault(Joi.string().valid("name", "stock", "expiry", "status"), "name"),
  sortDir: orDefault(Joi.string().lowercase().valid("asc", "desc"), "asc"),
  pageNumber: orDefault(Joi.number().integer().min(1), 1),
  // Paging is opt-in, same as purchase orders: no pageSize (or 0) returns every matching row.
  pageSize: orDefault(Joi.number().integer().min(0).max(100000), 0),
});

const batchesQuerySchema = Joi.object({
  medicineId: optional(id),
  search,
  expiryStatus: orDefault(Joi.string().uppercase().valid("ALL", "EXPIRED", "EXPIRING", "VALID"), "ALL"),
  expiryWithinDays: orDefault(count.max(3650), 30),
  includeZeroStock: orDefault(Joi.boolean(), true),
});

const stockMovementsQuerySchema = Joi.object({
  medicineId: optional(id),
  batchId: optional(id),
  movementType: optional(Joi.string().valid(...MOVEMENT_TYPES)),
  fromDate: optional(date),
  toDate: optional(date),
  topN: orDefault(Joi.number().integer().min(1).max(100000), 500),
}).custom((q, h) => (q.fromDate && q.toDate && q.toDate < q.fromDate ? h.message("toDate can't be before fromDate.") : q));

// Add New Medicine form. The procedure re-checks everything (duplicates, expiry after today, pack multiples).
const hasStock = Joi.ref("openingStock");
const createSchema = Joi.object({
  categoryId: id.required(),
  medicineName: text(150).required(),
  genericName: optional(text(150)),
  strength: text(50).required(),
  dosageForm: text(30).default("Tablet"),
  unit: text(30).required(),
  openingStock: count.default(0),
  batchNumber: Joi.when(hasStock, { is: Joi.number().greater(0), then: text(50).required(), otherwise: optional(text(50)) }),
  expiryDate: Joi.when(hasStock, { is: Joi.number().greater(0), then: date.custom(rules.notPast).required(), otherwise: optional(date.custom(rules.notPast)) }),
  supplierId: id.required(),
  storageLocation: text(100).required(),
  reorderLevel: count.required(),
  dispensingRule: Joi.string().valid(...RULES).default("Unit"),
  packSize: Joi.when("dispensingRule", { is: "Pack", then: Joi.number().integer().min(2).required(), otherwise: optional(Joi.number().integer().min(2)) }),
  purchasePrice: money.min(0.01).required(),
  sellingPrice: money.min(0.01).required(),
}).custom((b, h) => (b.sellingPrice < b.purchasePrice ? h.message("sellingPrice can't be lower than purchasePrice.") : b));

// Edit Medicine form: anything left out (null) keeps its current value.
const updateSchema = Joi.object({
  purchasePrice: optional(money.min(0.01)),
  sellingPrice: optional(money.min(0.01)),
  supplierId: optional(id),
  reorderLevel: optional(count),
  dispensingRule: optional(Joi.string().valid(...RULES)),
  packSize: optional(Joi.number().integer().min(2)),
  storageLocation: Joi.string().trim().min(1).max(100).allow(null), // null = keep; "" or spaces is rejected
}).custom((b, h) => {
  if (Object.values(b).every((v) => v === null)) return h.message("Send at least one field to change.");
  if (b.dispensingRule === "Pack" && !b.packSize) return h.message("packSize is required when dispensingRule is Pack.");
  if (b.purchasePrice !== null && b.sellingPrice !== null && b.sellingPrice < b.purchasePrice) return h.message("sellingPrice can't be lower than purchasePrice.");
  return b;
});

// Adjust Stock dialog. Only Correction may be negative/positive; a reason is required when stock goes down.
const adjustSchema = Joi.object({
  batchId: id.required(),
  adjustmentType: Joi.string().valid(...ADJUSTMENT_TYPES).required(),
  quantity: Joi.number().integer().min(-1000000).max(1000000).invalid(0).required()
    .when("adjustmentType", { not: "Correction", then: Joi.number().positive() }),
  reason: Joi.when("adjustmentType", {
    is: "Correction",
    then: Joi.when("quantity", { is: Joi.number().negative(), then: text(500).required(), otherwise: optional(text(500)) }),
    otherwise: text(500).required(),
  }),
  notes: optional(text(500)),
});

const activitySchema = Joi.object({
  activityType: Joi.string().trim().lowercase().valid(...ACTIVITY_TYPES).required(),
  message: text(500).required(),
  module: text(50).default("Pharmacy"),
  tableName: optional(text(128)),
  recordId: optional(Joi.alternatives(Joi.number(), text(50)).custom(String)),
  oldValue: optional(Joi.alternatives(Joi.object(), Joi.array().max(100), Joi.string().max(1000))),
  newValue: optional(Joi.alternatives(Joi.object(), Joi.array().max(100), Joi.string().max(1000))),
});

// LoggedInUserId is always the token's user, never the body.
const list = (fn, noun) => asyncHandler(async (req, res) => {
  const data = await fn(req.user.id, req.query);
  return success(res, { data, message: `${data.length} ${noun} found.` });
});

const categories = list(service.categories, "category(ies)");
const dosageForms = list((userId) => service.dosageForms(userId), "dosage form(s)");

const createCategory = asyncHandler(async (req, res) => {
  const data = await service.createCategory(req.user.id, req.body);
  return success(res, { data, message: data?.message || data?.Message || "Category added.", status: 201 });
});

const createDosageForm = asyncHandler(async (req, res) => {
  const data = await service.createDosageForm(req.user.id, req.body);
  return success(res, { data, message: data?.message || data?.Message || "Dosage form added.", status: 201 });
});

const createSupplier = asyncHandler(async (req, res) => {
  const data = await service.createSupplier(req.user.id, req.body);
  return success(res, { data, message: data?.message || data?.Message || "Supplier added.", status: 201 });
});
const suppliers = list(service.suppliers, "supplier(s)");
// const storageLocations = list(() => service.storageLocations(), "storage location(s)");
const storageLocations = list(service.storageLocations, "storage location(s)");
const batches = list(service.batches, "batch(es)");
const stockMovements = list(service.stockMovements, "stock movement(s)");

// const summary = asyncHandler(async (req, res) => success(res, { data: await service.summary() }));
const summary = asyncHandler(async (req, res) =>
  success(res, { data: await service.summary(req.user.id) })
);

const medicines = asyncHandler(async (req, res) => {
  const { items, meta } = await service.medicines(req.user.id, req.query);
  return success(res, { data: items, meta, message: `${meta.totalRows} medicine(s) found.` });
});

const medicineById = asyncHandler(async (req, res) => success(res, { data: await service.medicineById(req.user.id, req.params.id) }));

const createMedicine = asyncHandler(async (req, res) => {
  const data = await service.createMedicine(req.user.id, req.body);
  return success(res, { data, message: data?.message || "Medicine added.", status: 201 });
});

const updateMedicine = asyncHandler(async (req, res) => {
  const data = await service.updateMedicine(req.user.id, req.params.id, req.body);
  return success(res, { data, message: data?.message || "Medicine updated." });
});

const adjustStock = asyncHandler(async (req, res) => {
  const data = await service.adjustStock(req.user.id, req.params.id, req.body);
  return success(res, { data, message: data?.message || "Stock adjusted." });
});

const logActivity = asyncHandler(async (req, res) => {
  const data = await service.logActivity(req.user.id, req.body);
  return success(res, { data, message: "Activity logged.", status: 201 });
});

module.exports = {
  categories, suppliers, storageLocations, summary, medicines, medicineById, batches, stockMovements,
  createMedicine, updateMedicine, adjustStock, logActivity, createCategory, createSupplier, dosageForms, createDosageForm,
  schemas: {
    idParamSchema, categoriesQuerySchema, suppliersQuerySchema, medicinesQuerySchema, batchesQuerySchema,
    stockMovementsQuerySchema, createSchema, updateSchema, adjustSchema, activitySchema,
    createCategorySchema, createSupplierSchema, createDosageFormSchema,
  },
};