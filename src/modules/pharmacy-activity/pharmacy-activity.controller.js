const Joi = require("joi");
const service = require("./pharmacy-activity.service");
const { success } = require("../../utils/response");
const { asyncHandler } = require("../../middleware/error.middleware");
const rules = require("../../utils/rules");

// Blank = not sent (null for the procedure). category "All" counts as not sent too.
const optional = (schema) => schema.empty("").allow(null).default(null);

const listQuerySchema = Joi.object({
  search: optional(rules.plain(200)),
  // Prescription, Dispensing, Inventory, Purchase, Compliance, Transfer. Not checked against a list here:
  // the procedure owns the category mapping.
  category: optional(rules.plain(50)).custom((v) => (v && v.toLowerCase() === "all" ? null : v)),
  fromDate: optional(rules.isoDate),
  toDate: optional(rules.isoDate),
  pageNumber: Joi.number().integer().min(1).empty("").default(1),
  // Default 50 rows (the log keeps growing); 0 returns every matching entry.
  pageSize: Joi.number().integer().min(0).max(100000).empty("").default(50),
}).custom((q, h) => (q.fromDate && q.toDate && q.fromDate > q.toDate ? h.message("fromDate can't be after toDate.") : q));

// LoggedInUserId is always the token's user.
const list = asyncHandler(async (req, res) => {
  const { items, meta } = await service.list(req.user.id, req.query);
  return success(res, { data: items, meta, message: `${meta.totalRows} activity record(s) found.` });
});

module.exports = { list, schemas: { listQuerySchema } };
