const Joi = require("joi");
const service = require("./pharmacy-reports.service");
const { success } = require("../../utils/response");
const { asyncHandler } = require("../../middleware/error.middleware");
const rules = require("../../utils/rules");

// Date range for every report: fromDate / toDate (YYYY-MM-DD, both included, at most 366 days).
// Either can be left out: toDate defaults to today (IST), fromDate to `days` days ending on toDate (default 7),
// so the Dashboard chart can call ?days=7 and the Reports page can send exact dates.
const istDate = (offsetDays = 0) => new Date(Date.now() + 330 * 60000 + offsetDays * 86400000).toISOString().slice(0, 10);
const shift = (ymd, days) => new Date(Date.parse(`${ymd}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

const range = {
  fromDate: rules.isoDate.empty(""),
  toDate: rules.isoDate.empty(""),
  days: Joi.number().integer().min(1).max(366).empty("").default(7),
};
const withRange = (keys = {}) => Joi.object({ ...range, ...keys }).custom((q, h) => {
  const toDate = q.toDate ?? istDate();
  const fromDate = q.fromDate ?? shift(toDate, 1 - q.days);
  if (fromDate > toDate) return h.message("fromDate can't be after toDate.");
  if ((Date.parse(toDate) - Date.parse(fromDate)) / 86400000 > 365) return h.message("The date range can't be longer than one year.");
  const { days, ...rest } = q;
  return { ...rest, fromDate, toDate };
});

const rangeQuerySchema = withRange();
const topQuerySchema = withRange({ top: Joi.number().integer().min(1).max(100).empty("").default(6) });
const spendingQuerySchema = Joi.object({ months: Joi.number().integer().min(1).max(12).empty("").default(6) });

// LoggedInUserId is always the token's user. Every response echoes the period it covers.
const period = ({ fromDate, toDate }) => ({ fromDate, toDate });

const dispensingTrend = asyncHandler(async (req, res) => {
  const data = await service.dispensingTrend(req.user.id, req.query);
  return success(res, { data, meta: period(req.query), message: `${data.length} day(s).` });
});

const purchaseSpending = asyncHandler(async (req, res) => {
  const data = await service.purchaseSpending(req.user.id, req.query);
  return success(res, { data, meta: { months: req.query.months }, message: `${data.length} month(s).` });
});

const topMedicines = asyncHandler(async (req, res) => {
  const data = await service.topMedicines(req.user.id, req.query);
  return success(res, { data, meta: period(req.query), message: `${data.length} medicine(s).` });
});

const stockMovements = asyncHandler(async (req, res) =>
  success(res, { data: await service.stockMovements(req.user.id, req.query), meta: period(req.query) }));

const summary = asyncHandler(async (req, res) =>
  success(res, { data: await service.summary(req.user.id, req.query), meta: period(req.query) }));

module.exports = {
  dispensingTrend, purchaseSpending, topMedicines, stockMovements, summary,
  schemas: { rangeQuerySchema, topQuerySchema, spendingQuerySchema },
};
