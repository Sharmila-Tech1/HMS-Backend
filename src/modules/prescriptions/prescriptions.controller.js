const { randomUUID } = require("crypto");
const Joi = require("joi");
const service = require("./prescriptions.service");
const { success } = require("../../utils/response");
const { dateParam } = require("../../utils/date");
const { asyncHandler, ApiError } = require("../../middleware/error.middleware");
const rules = require("../../utils/rules");

const text = (max) => Joi.string().trim().max(max).allow(null, "").empty("").default(null);
const whole = (min, max) => Joi.number().integer().min(min).max(max).allow(null).default(null);
// Vitals reach the procedure as numbers (the columns are INT/DECIMAL), so units are dropped: "72 bpm" -> 72, "98.6 F" -> 98.6.
// ponytail: whole-number columns (pulse, SpO2, sugar) are rounded; add a unit-aware conversion only if the frontend ever sends C or lb.
// Each vital also has a believable range, so a typo like a pulse of 7200 or a weight of 0 is refused. (Temperature range covers both C and F.)
const vital = (whole, min, max) => Joi.any().empty(null, "").default(null).custom((v, h) => {
  const n = parseFloat(String(v).replace(/,/g, ""));
  if (!Number.isFinite(n)) return h.error("any.invalid");
  if (n < min || n > max) return h.message(`{{#label}} must be between ${min} and ${max}.`);
  return whole ? Math.round(n) : n;
}).messages({ "any.invalid": "{{#label}} must be a number." });
const bp = Joi.any().empty(null, "").default(null).custom((v, h) => {
  const m = /(\d{2,3})\s*\/\s*(\d{2,3})/.exec(String(v));
  if (!m) return h.error("any.invalid");
  const [high, low] = [Number(m[1]), Number(m[2])];
  if (high < 50 || high > 300 || low < 30 || low > 200 || low >= high) return h.message("{{#label}} must be a real reading such as 120/80 (top number higher than the bottom).");
  return `${high}/${low}`;
}).messages({ "any.invalid": "{{#label}} must look like 120/80." });
// A follow-up date can't be in the past (one day of slack for time zones).
const notPast = (v, h) => (v && v < new Date(Date.now() - 864e5).toISOString().slice(0, 10) ? h.message("{{#label}} can't be in the past.") : v);
// Allowed values, from the CHECK constraints in the database (confirmed by the DB team). Form, Route and Timing have none yet, so they stay free text.
const OPTIONS = {
  frequencies: ["1-0-0 (Morning)", "1-0-1 (Twice daily)", "1-1-1 (Thrice daily)", "0-0-1 (Night)", "SOS (As needed)", "Stat (Immediate single dose)"],
  durations: ["3 Days", "5 Days", "7 Days", "14 Days", "30 Days", "60 Days", "90 Days", "Continuous"],
  labPriorities: ["Routine", "Urgent", "STAT"],
  categories: ["Cardiology", "Endocrine & Diabetes", "General Medicine", "Nephrology", "Orthopedics", "Pulmonology", "Gastroenterology", "Neurology"],
  statuses: ["New", "Active", "Refill Due", "Completed", "Dispensed", "Partially Dispensed", "Cancelled"],
  priorities: ["Low", "Normal", "Urgent", "Emergency"], // prescription priority; the default is Normal
};
// Item lists are sent to the SP as JSON. Each item needs its name field and the constrained fields must hold an allowed value;
// the rest (dosage, form, route, timing, instructions, icdCode, testCode...) are read by the procedure, so they pass through as sent.
const sortOrder = Joi.number().integer().min(1);
const id = Joi.number().integer().positive();
const nullable = (schema) => schema.allow(null, "").empty("");
const item = (fields) => Joi.object(fields).unknown(true);
const detailList = (schema) => Joi.array().items(schema).max(100).allow(null).default(null);
// The procedures read these exact keys (confirmed by the DB team). Frequency and duration have no check in the procedure, so any text up to 50 is accepted
// (the dropdown values in OPTIONS are suggestions). The frontend names quantity / labName / diagnosisName / code are accepted too.
const text50 = Joi.string().trim().max(50).allow(null, "");
const medicineItem = item({
  medicineId: id.required(), dosage: text50, frequency: text50, duration: text50, instructions: Joi.string().trim().max(500).allow(null, ""),
  prescribedQuantity: nullable(Joi.number().integer().greater(0)), quantity: nullable(Joi.number().integer().greater(0)),
});
const labItem = item({
  diagnosisLab: Joi.string().trim().max(200), labName: Joi.string().trim().max(200), testName: Joi.string().trim().max(200),
  priority: nullable(Joi.string().valid(...OPTIONS.labPriorities)), testCode: text50, instructions: Joi.string().trim().max(500).allow(null, ""),
}).or("diagnosisLab", "labName", "testName");
const diagnosisItem = item({
  diagnosis: Joi.string().trim().max(300), diagnosisName: Joi.string().trim().max(300), medicalCondition: Joi.string().trim().max(300), name: Joi.string().trim().max(300),
  icdCode: Joi.string().trim().max(30).allow(null, ""), code: Joi.string().trim().max(30).allow(null, ""),
}).or("diagnosis", "diagnosisName", "medicalCondition", "name");

// Fields shared by create and update. Names follow the procedures' parameters (camelCase).
const clinical = {
  patientName: rules.personName(200).allow(null, "").empty("").default(null), age: whole(0, 150), gender: Joi.string().valid("Male", "Female", "Other").allow(null).default(null),
  phone: rules.phone.allow(null, "").empty("").default(null), category: text(100),
  chiefComplaints: text(2000), clinicalObservations: text(2000), diagnosis: text(2000),
  vitalsBp: bp, vitalsPulse: vital(true, 20, 300), vitalsSpo2: vital(true, 30, 100), vitalsTemp: vital(false, 30, 115), vitalsWeight: vital(false, 0.5, 500), vitalsHeight: vital(false, 20, 280),
  vitalsBmi: vital(false, 5, 100), vitalsRbs: vital(true, 10, 1000),
  generalAdvice: text(4000), followUpDays: whole(0, 3650), followUpText: text(500),
  followUpDate: dateParam.allow(null).default(null).custom(notPast), adviceLanguage: text(30),
  diagnoses: detailList(diagnosisItem), medicines: detailList(medicineItem).unique("medicineId").messages({ "array.unique": "The same medicine is added twice." }), labs: detailList(labItem), orderedLabs: detailList(labItem),
  priority: Joi.string().valid(...OPTIONS.priorities).allow(null).default(null), uhid: text(50),
};

// The doctor never comes from these fields (token), and the idempotency key can also come from a header.
const createSchema = Joi.object({
  ...clinical,
  appointmentId: id, patientId: id,
  overrideAllergyWarning: Joi.boolean().default(false), // the doctor confirms a drug-allergy warning
  idempotencyKey: text(100),
}).custom((b, helpers) => {
  if (!(b.appointmentId || b.patientId || b.patientName)) return helpers.error("any.invalid");
  if (!(b.medicines?.length || (b.labs ?? b.orderedLabs)?.length)) return helpers.error("order.empty"); // the procedure refuses diagnoses alone
  return b;
}).messages({ "any.invalid": "Send patientId, appointmentId or patientName.", "order.empty": "At least one medicine or lab order is required." }); // not .or(): the null defaults would count as sent

const updateSchema = Joi.object({ ...clinical, status: Joi.string().valid(...OPTIONS.statuses).allow(null).default(null) });

const idParamSchema = Joi.object({ id: id.required() });
const reasonSchema = Joi.object({ reason: text(500) });

const listSchema = Joi.object({
  search: text(100), status: Joi.string().valid(...OPTIONS.statuses).allow(null).default(null), category: text(100), fromDate: dateParam.default(null), toDate: dateParam.default(null),
  patientId: id.default(null), doctorId: id.default(null), sort: text(30),
  page: Joi.number().integer().min(1).default(1), pageSize: Joi.number().integer().min(1).max(100).default(10),
}).custom((q, helpers) => (q.fromDate && q.toDate && q.toDate < q.fromDate ? helpers.error("date.min") : q))
  .messages({ "date.min": "toDate can't be before fromDate." });

const presetsSchema = Joi.object({ category: text(50) });
const medicinesSchema = Joi.object({
  q: Joi.string().trim().min(2).max(100).required(), limit: Joi.number().integer().min(1).max(50).default(15),
  category: text(50), inStockOnly: Joi.boolean().default(false),
});
const patientIdParamSchema = Joi.object({ patientId: id.required() });
const patientListSchema = Joi.object({
  page: Joi.number().integer().min(1).default(1), pageSize: Joi.number().integer().min(1).max(100).default(10),
});

// The doctor list returns two result sets that arrive as one flat list: the prescriptions (each row carries FilteredCount = matches before paging),
// then one summary row for ALL of the doctor's prescriptions (TotalPrescriptions, ActivePrescriptions, RefillDue, TodayIST, TotalMedicineItems).
// The patient list has TotalRecords on each row. The count columns are moved into meta.
const listResponse = (rows, { page, pageSize }, what) => {
  const summary = rows.find((r) => "TotalPrescriptions" in r);
  const items = rows.filter((r) => "PrescriptionId" in r);
  const total = Number(items[0]?.FilteredCount ?? items[0]?.TotalRecords ?? items[0]?.TotalCount ?? items.length);
  const data = items.map(({ FilteredCount, TotalRecords, TotalCount, ...row }) => row);
  const meta = { total, page, pageSize, totalPages: Math.ceil(total / pageSize), overallTotal: summary?.TotalPrescriptions ?? total };
  if (summary) meta.summary = { Total: summary.TotalPrescriptions, Active: summary.ActivePrescriptions, RefillDue: summary.RefillDue, TodayCount: summary.TodayIST, TotalMeds: summary.TotalMedicineItems };
  return { data, meta, message: `${total} ${what} found.` };
};

const create = asyncHandler(async (req, res) => {
  // The procedure needs a key. A retry that sends the same key never creates a second prescription; with none sent, a fresh one is made.
  const key = req.get("Idempotency-Key") || req.body.idempotencyKey || randomUUID();
  if (key.length > 100) throw new ApiError(422, "Idempotency-Key can be at most 100 characters.");
  const data = await service.create(req.user.id, req.body, key);
  // A possible drug-allergy match creates nothing: show the warning, and resend with overrideAllergyWarning: true to go on.
  if (data?.WarningMessage) {
    return res.status(409).json({ success: false, message: data.WarningMessage, data: { allergyWarning: true, matchedMedicine: data.MatchedMedicine ?? null } });
  }
  const again = Number(data?.AlreadyCreated) === 1; // same Idempotency-Key as an earlier call: nothing new was made
  return success(res, { data, message: again ? "This prescription was already created." : "Prescription created.", status: again ? 200 : 201 });
});
const update = asyncHandler(async (req, res) => {
  const data = await service.update(req.user.id, req.params.id, req.body);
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
  const data = await service.searchMedicines(req.query);
  return success(res, { data, message: `${data.length} medicine(s) found.` });
});

const patientHistory = asyncHandler(async (req, res) => success(res, listResponse(await service.patientHistory(req.user.id, req.params.patientId, req.query), req.query, "prescription(s)")));
const patientList = asyncHandler(async (req, res) => success(res, listResponse(await service.patientList(req.user.id, req.query), req.query, "prescription(s)")));
const patientGetOne = asyncHandler(async (req, res) => success(res, { data: await service.patientGetOne(req.user.id, req.params.id) }));

module.exports = {
  create, update, list, getOne, cancel, refill, remove, options, presets, searchMedicines, patientList, patientGetOne, patientHistory,
  schemas: { createSchema, updateSchema, idParamSchema, reasonSchema, listSchema, presetsSchema, medicinesSchema, patientListSchema, patientIdParamSchema },
};
