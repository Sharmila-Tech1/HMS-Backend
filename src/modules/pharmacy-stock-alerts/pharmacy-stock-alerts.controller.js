const Joi = require("joi");
const service = require("./pharmacy-stock-alerts.service");
const { success } = require("../../utils/response");
const { asyncHandler } = require("../../middleware/error.middleware");
const { PHARMACY_PAGE_KEYS } = require("../../utils/paginate");

const id = Joi.number().integer().positive();
const ALERT_TYPES = ["OUT_OF_STOCK", "EXPIRED", "EXPIRING_SOON", "LOW_STOCK", "PURCHASE_ORDER"];

// type: any of the above or ALL (any case; "expiring" works too, as in the procedure). Blank = ALL.
// daysToExpiry: how far ahead counts as "expiring soon" (procedure allows 0-3650 and rejects NULL, so default 30).
const listQuerySchema = Joi.object({
  type: Joi.string().trim().uppercase().empty("").default("ALL")
    .valid("ALL", "EXPIRING", ...ALERT_TYPES)
    .messages({ "any.only": "type must be one of: ALL, OUT_OF_STOCK, EXPIRED, EXPIRING_SOON, LOW_STOCK, PURCHASE_ORDER." }),
  search: Joi.string().trim().max(150).empty("").allow(null).default(null),
  daysToExpiry: Joi.number().integer().min(0).max(3650).empty("").default(30),
  ...PHARMACY_PAGE_KEYS,
});

// A purchase-order alert is identified by purchaseOrderId; every other alert by medicineId (never both).
const reviewSchema = Joi.object({
  alertType: Joi.string().trim().uppercase().valid(...ALERT_TYPES).required(),
  reviewed: Joi.boolean().required(),
  medicineId: Joi.when("alertType", { is: "PURCHASE_ORDER", then: Joi.forbidden(), otherwise: id.required() }),
  purchaseOrderId: Joi.when("alertType", { is: "PURCHASE_ORDER", then: id.required(), otherwise: Joi.forbidden() }),
});

// LoggedInUserId is always the token's user, never the body.
const list = asyncHandler(async (req, res) => {
  const { items, meta } = await service.list(req.user.id, req.query);
  return success(res, { data: items, meta, message: `${meta.total} active alert(s).` });
});

const setReview = asyncHandler(async (req, res) => {
  const { alertType, medicineId = null, purchaseOrderId = null, reviewed } = req.body;
  const data = await service.setReview(req.user.id, { alertType, medicineId, purchaseOrderId, reviewed });
  return success(res, { data, message: data?.Message || (reviewed ? "Alert marked as reviewed." : "Alert review undone.") });
});

module.exports = { list, setReview, schemas: { listQuerySchema, reviewSchema } };