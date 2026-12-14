const Joi = require("joi");
const service = require("./pharmacy-prescriptions.service");
const { success } = require("../../utils/response");
const { ApiError, asyncHandler } = require("../../middleware/error.middleware");

// Same conventions as the other pharmacy modules: a blank value counts as not sent,
// and an optional field goes to the procedure as NULL.
const optional = (schema) => schema.empty("").allow(null).default(null);
const orDefault = (schema, value) => schema.empty("").default(value);
const id = Joi.number().integer().positive();
const text = (max) => Joi.string().trim().max(max);

// Values the Prescriptions screen uses. The pharmacist sets only these three statuses:
// Mark for review and Resume both move a prescription to Pending Review, Hold sets On Hold,
// and Cancel needs a reason. Dispensed and Partially Dispensed are set by dispensing, never here.
const SETTABLE_STATUSES = ["Pending Review", "On Hold", "Cancelled"];
// prescriptions.Status is one shared column, so a prescription may hold a doctor-side value.
// The filter accepts every value that can appear; only SETTABLE_STATUSES may be written.
const FULFILMENT_STATUSES = ["New", "Pending Review", "Partially Dispensed", "Dispensed", "Cancelled", "On Hold"];
const CLINICAL_STATUSES = ["Active", "Refill Due", "Completed"];
const ALL_STATUSES = [...FULFILMENT_STATUSES, ...CLINICAL_STATUSES];
const PRIORITIES = ["Low", "Normal", "Emergency"];
// The procedure accepts Today / 7 Days / 30 Days; "All" is NULL, not a string (confirmed 03-Dec).
const DATE_RANGES = ["Today", "7 Days", "30 Days"];

const idParamSchema = Joi.object({ id: id.required() });
const patientParamSchema = Joi.object({ patientId: id.required() });

const listQuerySchema = Joi.object({
  search: optional(text(150)),                              // Rx number, patient, UHID or doctor
  status: optional(Joi.string().valid(...ALL_STATUSES)),
  priority: optional(Joi.string().valid(...PRIORITIES)),
  doctorId: optional(id),
  departmentId: optional(id),
  dateRange: optional(Joi.string().valid(...DATE_RANGES)),   // "All" on the screen = not sent = NULL
  queueOnly: orDefault(Joi.boolean(), false),               // only prescriptions still needing action
  pageNumber: orDefault(Joi.number().integer().min(1), 1),
  pageSize: orDefault(Joi.number().integer().min(0).max(100000), 0), // 0 = every matching row
});

// A reason is required when cancelling, so the audit entry says why.
const statusSchema = Joi.object({
  status: Joi.string().valid(...SETTABLE_STATUSES).required()
    .messages({ "any.only": `status must be ${SETTABLE_STATUSES.join(", ")}.` }),
  reason: Joi.when("status", { is: "Cancelled", then: text(500).required(), otherwise: optional(text(500)) }),
});

const prioritySchema = Joi.object({
  priority: Joi.string().valid(...PRIORITIES).required()
    .messages({ "any.only": `priority must be ${PRIORITIES.join(", ")}.` }),
});

// Dispense form: one item per prescription line being handed out. Quantity is always in units -
// the screen converts whole packs to units before sending. allowOverPrescribed must be sent
// deliberately; the procedure rejects over-prescribed quantities without it.
const dispenseSchema = Joi.object({
  items: Joi.array().min(1).unique("prescriptionDetailId").required().items(Joi.object({
    prescriptionDetailId: id.required(),
    batchId: id.required(),
    quantity: Joi.number().integer().min(1).required(),
  })).messages({ "array.unique": "A prescription line can appear only once per dispense." }),
  allowOverPrescribed: orDefault(Joi.boolean(), false),
});

// LoggedInUserId is always the token's user, never the body.
const list = asyncHandler(async (req, res) => {
  const { items, meta } = await service.list(req.user.id, req.query);
  return success(res, { data: items, meta, message: `${meta.totalRows} prescription(s) found.` });
});

const filters = asyncHandler(async (req, res) => success(res, { data: await service.filters(req.user.id) }));

const summary = asyncHandler(async (req, res) => success(res, { data: await service.summary(req.user.id) }));

const getById = asyncHandler(async (req, res) => {
  const data = await service.getById(req.user.id, req.params.id);
  if (!data) throw new ApiError(404, "Prescription not found.");
  return success(res, { data });
});

const patientHistory = asyncHandler(async (req, res) => {
  const data = await service.patientHistory(req.user.id, req.params.patientId);
  return success(res, { data, message: `${data.length} prescription(s) found.` });
});

const patientReports = asyncHandler(async (req, res) => {
  const data = await service.patientReports(req.user.id, req.params.patientId);
  return success(res, { data, message: `${data.length} report(s) found.` });
});

const setStatus = asyncHandler(async (req, res) => {
  const data = await service.setStatus(req.user.id, req.params.id, req.body);
  return success(res, { data, message: data?.message || data?.Message || "Status updated." });
});

const setPriority = asyncHandler(async (req, res) => {
  const data = await service.setPriority(req.user.id, req.params.id, req.body.priority);
  return success(res, { data, message: data?.message || data?.Message || "Priority updated." });
});

// req.ip is the caller's address; the procedure stores it on the audit entry.
const dispense = asyncHandler(async (req, res) => {
  const data = await service.dispense(req.user.id, req.params.id, req.body, req.ip);
  return success(res, { data, message: data?.message || data?.Message || "Dispensed." });
});

module.exports = {
  list, filters, summary, getById, patientHistory, patientReports, setStatus, setPriority, dispense,
  schemas: { idParamSchema, patientParamSchema, listQuerySchema, statusSchema, prioritySchema, dispenseSchema },
};
