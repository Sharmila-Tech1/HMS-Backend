const Joi = require("joi");
const service = require("./pharmacy-purchase-orders.service");
const { success } = require("../../utils/response");
const { asyncHandler } = require("../../middleware/error.middleware");
const rules = require("../../utils/rules");

// Same conventions as pharmacy-inventory: a blank value counts as not sent; optional = null for the procedure.
const optional = (schema) => schema.empty("").allow(null).default(null);
const orDefault = (schema, value) => schema.empty("").default(value);
const id = Joi.number().integer().positive();
const date = rules.isoDate;
const money = Joi.number().positive().max(10000000).precision(2);

// Statuses as the Purchase Orders page shows them (the procedures map legacy 'Pending' / 'PartiallyReceived').
const STATUSES = ["Pending Approval", "Approved", "Ordered", "Partially Received", "Received", "Cancelled"];

const idParamSchema = Joi.object({ id: id.required() });

const listQuerySchema = Joi.object({
  search: optional(Joi.string().trim().max(150)),
  // One status, or several comma-separated (status=Ordered,Approved).
  status: optional(Joi.string().trim().custom((v, h) => (
    v.split(",").map((s) => s.trim()).every((s) => STATUSES.includes(s))
      ? v
      : h.message(`status must be one of: ${STATUSES.join(", ")} (several can be sent comma-separated).`)
  ))),
  receivableOnly: orDefault(Joi.boolean(), false), // true = only Ordered / Partially Received (Goods Received page)
  supplierId: optional(id),
  pageNumber: orDefault(Joi.number().integer().min(1), 1),
  // Paging is opt-in: no pageSize (or 0) returns every matching row. The Goods Received queue and
  // the supplier drawer ask for the whole list, so a silent 25-row cut would hide orders from them.
  pageSize: orDefault(Joi.number().integer().min(0).max(100000), 0),
});

const recentReceiptsQuerySchema = Joi.object({ top: orDefault(Joi.number().integer().min(1).max(100), 8) });

// Create Purchase Order form. The procedure re-checks supplier, active medicines and duplicates.
const createSchema = Joi.object({
  supplierId: id.required(),
  expectedDelivery: optional(date.custom(rules.notPast)), // optional since the procedure allows NULL; a past date is still rejected
  priority: orDefault(Joi.string().valid("Normal", "Urgent", "Low"), "Normal"),
  notes: optional(rules.plain(500)),
  items: Joi.array().min(1).max(100).unique("medicineId").required().items(Joi.object({
    medicineId: id.required(),
    quantity: Joi.number().integer().min(1).max(1000000).required(),
    unitCost: money.required(),
  })).messages({ "array.unique": "A medicine can appear only once per purchase order." }),
});

// Approve / mark ordered / cancel. Ordered may now come straight from Pending Approval, so the page's
// one-click approve is one request. Partially Received and Received are set only by receiving goods.
const statusSchema = Joi.object({ status: Joi.string().valid("Approved", "Ordered", "Cancelled").required() });

// Goods Received form: one line per PO item. Quantity 0 = not arrived (nothing else needed for that line).
const arrived = { is: Joi.number().greater(0), then: Joi.required() };
const receiveSchema = Joi.object({
  lines: Joi.array().min(1).max(100).unique("purchaseOrderItemId").required().items(Joi.object({
    purchaseOrderItemId: id.required(),
    quantity: Joi.number().integer().min(0).max(1000000).required(),
    batchNumber: Joi.string().trim().max(50).allow("", null).when("quantity", { ...arrived, then: Joi.string().trim().max(50).required() }),
    expiryDate: date.custom(rules.notPast).allow("", null).when("quantity", { ...arrived, then: date.custom(rules.notPast).required() }),
    purchasePrice: money.allow(null).when("quantity", { ...arrived, then: money.required() }),
  })),
}).custom((b, h) => (b.lines.some((l) => l.quantity > 0) ? b : h.message("Receive at least one item (a quantity above 0).")))
  .messages({ "array.unique": "A purchase order line can appear only once." });

// LoggedInUserId is always the token's user, never the body.
const list = asyncHandler(async (req, res) => {
  const { items, meta } = await service.list(req.user.id, req.query);
  return success(res, { data: items, meta, message: `${meta.totalRows} purchase order(s) found.` });
});

const getById = asyncHandler(async (req, res) => success(res, { data: await service.getById(req.user.id, req.params.id) }));

const medicines = asyncHandler(async (req, res) => {
  const data = await service.medicines(req.user.id);
  return success(res, { data, message: `${data.length} medicine(s) found.` });
});

const create = asyncHandler(async (req, res) => {
  const data = await service.create(req.user.id, req.body);
  return success(res, { data, message: data?.message || "Purchase order created.", status: 201 });
});

const updateStatus = asyncHandler(async (req, res) => {
  const data = await service.updateStatus(req.user.id, req.params.id, req.body.status);
  return success(res, { data, message: data?.message || "Status updated." });
});

const receive = asyncHandler(async (req, res) => {
  const data = await service.receive(req.user.id, req.params.id, req.body.lines);
  return success(res, { data, message: data?.message || "Goods received." });
});

const recentReceipts = asyncHandler(async (req, res) => {
  const data = await service.recentReceipts(req.user.id, req.query);
  return success(res, { data, message: `${data.length} receipt(s) found.` });
});

module.exports = {
  list, getById, medicines, create, updateStatus, receive, recentReceipts,
  schemas: { idParamSchema, listQuerySchema, recentReceiptsQuerySchema, createSchema, statusSchema, receiveSchema },
};