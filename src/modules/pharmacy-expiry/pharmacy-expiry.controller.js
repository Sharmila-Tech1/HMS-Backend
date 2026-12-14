const Joi = require("joi");
const service = require("./pharmacy-expiry.service");
const { success } = require("../../utils/response");
const { asyncHandler } = require("../../middleware/error.middleware");
const rules = require("../../utils/rules");
const { PHARMACY_PAGE_KEYS, pharmacyPage } = require("../../utils/paginate");

// Same conventions as the other pharmacy modules: blank = not sent; optional = null for the procedure.
const optional = (schema) => schema.empty("").allow(null).default(null);
const id = Joi.number().integer().positive();
const text = rules.plain;

// sp_GetExpiringBatches accepts ALL | EXPIRED | WITHIN_7_DAYS | WITHIN_30_DAYS | WITHIN_90_DAYS | OVER_90_DAYS
// and rejects NULL. The page's tab keys (expired | 7 | 30 | 90 | 90plus) are mapped; the procedure's own
// names work too (any case); no bucket = ALL (the page loads the full list once and counts tabs from it).
const BUCKETS = {
  all: "ALL",
  expired: "EXPIRED",
  7: "WITHIN_7_DAYS", within_7_days: "WITHIN_7_DAYS",
  30: "WITHIN_30_DAYS", within_30_days: "WITHIN_30_DAYS",
  90: "WITHIN_90_DAYS", within_90_days: "WITHIN_90_DAYS",
  "90plus": "OVER_90_DAYS", over_90_days: "OVER_90_DAYS",
};
// (mapped in the handler: Joi skips custom rules for values in a .valid() list)
const bucket = Joi.string().trim().lowercase().empty("").default("all").valid(...Object.keys(BUCKETS))
  .messages({ "any.only": "bucket must be one of: expired, 7, 30, 90, 90plus (or empty for all)." });

const idParamSchema = Joi.object({ id: id.required() });
const batchesQuerySchema = Joi.object({ bucket, ...PHARMACY_PAGE_KEYS });
const returnsQuerySchema = Joi.object({ status: optional(text(30)), ...PHARMACY_PAGE_KEYS }); // status empty = all (NULL)

const createReturnSchema = Joi.object({
  batchId: id.required(),
  quantity: Joi.number().integer().min(1).max(1000000).required(),
  reason: text(500).required(), // sp_CreateSupplierReturn rejects an empty reason
  source: optional(text(150)), // page sends the supplier name
});

const statusSchema = Joi.object({
  status: text(30).required(), // page flow: Dispatched, Accepted
  notes: optional(text(500)),
});

// LoggedInUserId is always the token's user, never the body.
const expiringBatches = asyncHandler(async (req, res) => {
  const page = pharmacyPage(await service.expiringBatches(req.user.id, { bucket: BUCKETS[req.query.bucket] }), req.query);
  return success(res, { data: page.data, meta: page.meta, message: `${page.meta.totalRows} batch(es) found.` });
});

const supplierReturns = asyncHandler(async (req, res) => {
  const page = pharmacyPage(await service.supplierReturns(req.user.id, req.query), req.query);
  return success(res, { data: page.data, meta: page.meta, message: `${page.meta.totalRows} return(s) found.` });
});

const createReturn = asyncHandler(async (req, res) => {
  const data = await service.createReturn(req.user.id, req.body);
  return success(res, { data, message: data?.message || data?.Message || "Supplier return created.", status: 201 });
});

const updateReturnStatus = asyncHandler(async (req, res) => {
  const data = await service.updateReturnStatus(req.user.id, req.params.id, req.body);
  return success(res, { data, message: data?.message || data?.Message || "Return status updated." });
});

module.exports = {
  expiringBatches, supplierReturns, createReturn, updateReturnStatus,
  schemas: { idParamSchema, batchesQuerySchema, returnsQuerySchema, createReturnSchema, statusSchema },
};