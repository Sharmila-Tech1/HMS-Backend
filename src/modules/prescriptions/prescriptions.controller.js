const { randomUUID } = require("crypto");
const Joi = require("joi");
const service = require("./prescriptions.service");
const { success } = require("../../utils/response");
const { dateParam } = require("../../utils/date");
const { asyncHandler } = require("../../middleware/error.middleware");

const text = (max) => Joi.string().trim().max(max).allow(null, "").empty("").default(null);
const whole = (min, max) => Joi.number().integer().min(min).max(max).allow(null).default(null);
// Vitals reach the procedure as numbers (the columns are INT/DECIMAL), so units are dropped: "72 bpm" -> 72, "98.6 F" -> 98.6.
// ponytail: whole-number columns (pulse, SpO2, sugar) are rounded; add a unit-aware conversion only if the frontend ever sends C or lb.
const vital = (whole) => Joi.any().empty(null, "").default(null).custom((v, h) => {
  const n = parseFloat(String(v).replace(/,/g, ""));
  return Number.isFinite(n) ? (whole ? Math.round(n) : n) : h.error("any.invalid");
}).messages({ "any.invalid": "{{#label}} must be a number." });
const bp = Joi.any().empty(null, "").default(null).custom((v, h) => {
  const m = /(\d{2,3})\s*\/\s*(\d{2,3})/.exec(String(v));
  return m ? `${m[1]}/${m[2]}` : h.error("any.invalid");
}).messages({ "any.invalid": "{{#label}} must look like 120/80." });
// Allowed values, from the CHECK constraints in the database (confirmed by the DB team). Form, Route and Timing have none yet, so they stay free text.
const OPTIONS = {
  frequencies: ["1-0-0 (Morning)", "1-0-1 (Twice daily)", "1-1-1 (Thrice daily)", "0-0-1 (Night)", "SOS (As needed)", "Stat (Immediate single dose)"],
  durations: ["3 Days", "5 Days", "7 Days", "14 Days", "30 Days", "60 Days", "90 Days", "Continuous"],
  labPriorities: ["Routine", "Urgent", "STAT"],
  categories: ["Cardiology", "Endocrine & Diabetes", "General Medicine", "Nephrology", "Orthopedics", "Pulmonology", "Gastroenterology", "Neurology"],
  statuses: ["Active", "Refill Due", "Completed", "Cancelled"],
};
// Item lists are sent to the SP as JSON. Each item needs its name field and the constrained fields must hold an allowed value;
// the rest (dosage, form, route, timing, instructions, icdCode, testCode...) are read by the procedure, so they pass through as sent.
const sortOrder = Joi.number().integer().min(1);
const id = Joi.number().integer().positive();
const nullable = (schema) => schema.allow(null, "").empty("");
const item = (fields) => Joi.object(fields).unknown(true);
const detailList = (schema) => Joi.array().items(schema).max(100).allow(null).default(null);
const name = (max) => Joi.string().trim().min(1).max(max).required();
const medicineItem = item({
  drugName: name(200), frequency: nullable(Joi.string().valid(...OPTIONS.frequencies)), duration: nullable(Joi.string().valid(...OPTIONS.durations)),
  quantity: nullable(Joi.number().greater(0)), sortOrder,
});
const labItem = item({ labName: name(200), priority: nullable(Joi.string().valid(...OPTIONS.labPriorities)), sortOrder });
const diagnosisItem = item({ diagnosisName: name(300), sortOrder });

// Fields shared by create and update. Names follow the procedures' parameters (camelCase).
const clinical = {
  patientName: text(200), age: whole(0, 150), gender: Joi.string().valid("Male", "Female", "Other").allow(null).default(null),
  phone: text(20), category: Joi.string().valid(...OPTIONS.categories).allow(null).default(null),
  chiefComplaints: text(2000), clinicalObservations: text(2000), diagnosis: text(2000),
  vitalsBp: bp, vitalsPulse: vital(true), vitalsSpo2: vital(true), vitalsTemp: vital(false), vitalsWeight: vital(false), vitalsHeight: vital(false),
  vitalsBmi: vital(false), vitalsRbs: vital(true),
  generalAdvice: text(4000), followUpDays: whole(0, 3650), followUpText: text(500),
  followUpDate: dateParam.allow(null).default(null), adviceLanguage: text(30),
  diagnoses: detailList(diagnosisItem), medicines: detailList(medicineItem), labs: detailList(labItem),
  overrideAllergyWarning: Joi.boolean().default(false), // the doctor confirms a drug-allergy warning
};

// The doctor, the IP address and the idempotency key never come from these fields: token, request and header.
const createSchema = Joi.object({
  ...clinical,
  rxNumber: text(50), appointmentId: id, patientId: id, uhid: text(50), prescriptionDate: dateParam.allow(null).default(null),
  sourcePrescriptionId: id.allow(null).default(null),
  isDigitallySigned: Joi.boolean().default(false), signatureHash: text(500), certificateFingerprint: text(200), verificationCode: text(100),
  idempotencyKey: text(100),
}).custom((b, helpers) => (b.appointmentId || b.patientId || b.patientName ? b : helpers.error("any.invalid")))
  .messages({ "any.invalid": "Send patientId, appointmentId or patientName." }); // not .or(): the null defaults would count as sent

const updateSchema = Joi.object({ ...clinical, status: Joi.string().valid(...OPTIONS.statuses).allow(null).default(null), amendmentNote: text(1000) });

const idParamSchema = Joi.object({ id: id.required() });
const reasonSchema = Joi.object({ reason: text(500) });

const listSchema = Joi.object({
  search: text(100), status: Joi.string().valid(...OPTIONS.statuses).allow(null).default(null), category: Joi.string().valid(...OPTIONS.categories).allow(null).default(null), fromDate: dateParam.default(null), toDate: dateParam.default(null),
  patientId: id.default(null), doctorId: id.default(null), sort: text(30),
  page: Joi.number().integer().min(1).default(1), pageSize: Joi.number().integer().min(1).max(100).default(10),
}).custom((q, helpers) => (q.fromDate && q.toDate && q.toDate < q.fromDate ? helpers.error("date.min") : q))
  .messages({ "date.min": "toDate can't be before fromDate." });

const presetsSchema = Joi.object({ category: text(50) });
const medicinesSchema = Joi.object({
  q: Joi.string().trim().min(1).max(100).required(), limit: Joi.number().integer().min(1).max(50).default(20),
  category: text(50), inStockOnly: Joi.boolean().default(false),
});
const patientListSchema = Joi.object({
  page: Joi.number().integer().min(1).default(1), pageSize: Joi.number().integer().min(1).max(100).default(10),
});

// The list procedures return several result sets that arrive as one flat list: the prescriptions, then { FilteredCount },
// { OverallCount } and a summary row ({ Total, Active, RefillDue, TodayCount, TotalMeds }). Split them back apart.
// A procedure that returns none of the extras (or just a TotalCount column) still works.
const listResponse = (rows, { page, pageSize }, what) => {
  const data = rows.filter((r) => "PrescriptionId" in r);
  const extra = (key) => rows.find((r) => key in r)?.[key];
  const total = Number(extra("FilteredCount") ?? extra("TotalCount") ?? extra("TotalRecords") ?? data.length);
  const summary = rows.find((r) => "TodayCount" in r);
  const meta = { total, page, pageSize, totalPages: Math.ceil(total / pageSize), overallTotal: extra("OverallCount") ?? total };
  if (summary) meta.summary = summary;
  return { data, meta, message: `${total} ${what} found.` };
};

const create = asyncHandler(async (req, res) => {
  // The procedure needs a key. A retry that sends the same key never creates a second prescription; with none sent, a fresh one is made.
  const key = req.get("Idempotency-Key") || req.body.idempotencyKey || randomUUID();
  const data = await service.create(req.user.id, req.body, req.ip, key);
  return success(res, { data, message: data?.Message || "Prescription created.", status: 201 });
});
const update = asyncHandler(async (req, res) => {
  const data = await service.update(req.user.id, req.params.id, req.body, req.ip);
  return success(res, { data, message: data?.Message || "Prescription updated." });
});
const list = asyncHandler(async (req, res) => success(res, listResponse(await service.list(req.user.id, req.query), req.query, "prescription(s)")));
const getOne = asyncHandler(async (req, res) => success(res, { data: await service.getOne(req.user.id, req.params.id) }));
const cancel = asyncHandler(async (req, res) => {
  const data = await service.cancel(req.user.id, req.params.id, req.body.reason);
  return success(res, { data, message: data?.Message || "Prescription cancelled." });
});
const refill = asyncHandler(async (req, res) => {
  const data = await service.refill(req.user.id, req.params.id);
  return success(res, { data, message: data?.Message || "Prescription refilled.", status: 201 });
});
const remove = asyncHandler(async (req, res) => {
  const data = await service.remove(req.user.id, req.params.id, req.body.reason);
  return success(res, { data, message: data?.Message || "Prescription deleted." });
});
// Dropdown lists for the prescription form (frequency, duration, lab priority).
const options = (req, res) => success(res, { data: OPTIONS });

const presets = asyncHandler(async (req, res) => {
  const data = await service.presets(req.user.id, req.query.category);
  return success(res, { data, message: `${data.length} preset(s) found.` });
});
const searchMedicines = asyncHandler(async (req, res) => {
  const data = await service.searchMedicines(req.user.id, req.query);
  return success(res, { data, message: `${data.length} medicine(s) found.` });
});

const patientList = asyncHandler(async (req, res) => success(res, listResponse(await service.patientList(req.user.id, req.query), req.query, "prescription(s)")));
const patientGetOne = asyncHandler(async (req, res) => success(res, { data: await service.patientGetOne(req.user.id, req.params.id) }));

module.exports = {
  create, update, list, getOne, cancel, refill, remove, options, presets, searchMedicines, patientList, patientGetOne,
  schemas: { createSchema, updateSchema, idParamSchema, reasonSchema, listSchema, presetsSchema, medicinesSchema, patientListSchema },
};
