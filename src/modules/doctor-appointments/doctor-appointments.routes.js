const { Router } = require("express");
const Joi = require("joi");
const { runSp } = require("../../utils/sp");
const { success } = require("../../utils/response");
const { listPage, LIST_KEYS } = require("../../utils/paginate");
const { asyncHandler, ApiError } = require("../../middleware/error.middleware");
const { requireTokenRole } = require("../../middleware/auth.middleware");
const { dateParam } = require("../../utils/date");
const { validate } = require("../../middleware/validation.middleware");
const path = require("path");
const { UPLOAD_ROOT } = require("../patient-documents/patient-documents.service");
const { STATUSES } = require("../superadmin-appointments/superadmin-appointments.controller");

const date = dateParam;
// ?date=12/11/2026 is a shortcut for fromDate = toDate = that day.
const querySchema = Joi.object({
  date,
  fromDate: date,
  toDate: date,
  status: Joi.string().valid(...STATUSES).default(null),
  sort: Joi.string().lowercase().valid("asc", "desc").default("asc"), // by appointment time
  ...LIST_KEYS, // search is done by the procedure (@Search); page/pageSize/filter in Node
}).custom((q, helpers) => (q.fromDate && q.toDate && q.toDate < q.fromDate ? helpers.error("date.min") : q))
  .messages({ "date.min": "toDate can't be before fromDate." });

const router = Router();
router.use(requireTokenRole("Doctor"));

// The signed-in doctor's own appointments via the DB team's sp_Doctor_GetMyAppointments. The doctor comes from the token, never from the client.
// Date, status, search and sort run in the procedure; paging and filter[Column] run here.
const getMine = (userId, { day, fromDate, toDate, status = null, search = null, appointmentId = null, sort = "asc" }) => runSp(
  `EXEC dbo.sp_Doctor_GetMyAppointments @LoggedInUserId = :userId, @FromDate = :fromDate, @ToDate = :toDate, @Status = :status,
    @Search = :search, @AppointmentId = :appointmentId, @SortDirection = :sort`,
  { userId, fromDate: day || fromDate || null, toDate: day || toDate || null, status, search, appointmentId, sort: sort.toUpperCase() }
);

router.get("/", validate(querySchema, { source: "query" }), asyncHandler(async (req, res) => {
  const { date: day, fromDate, toDate, status, search, sort } = req.query;
  const rows = await getMine(req.user.id, { day, fromDate, toDate, status, search: search || null, sort });
  const { data, meta } = listPage(rows, { ...req.query, search: undefined });
  return success(res, { data, meta, message: `${meta.total} appointment(s) found.` });
}));

// One of the doctor's own appointments by id (404 if it isn't theirs).
router.get("/:id", validate(Joi.object({ id: Joi.number().integer().positive().required() }), { source: "params" }), asyncHandler(async (req, res) => {
  const [row] = await getMine(req.user.id, { appointmentId: req.params.id });
  if (!row) throw new ApiError(404, "Appointment not found.");
  return success(res, { data: row, message: "OK" });
}));

// Start Consult -> "In Consultation", Complete Consult -> "Completed", or "Cancelled". Saving a prescription does not change the status.
// sp_Doctor_UpdateAppointmentStatus checks ownership (403), existence (404) and the allowed move (409); the doctor comes from the token.
const DOCTOR_STATUSES = ["In Consultation", "Completed", "Cancelled"];
const statusBody = Joi.object({ status: Joi.string().trim().valid(...DOCTOR_STATUSES).required() });
router.patch("/:id/status", validate(Joi.object({ id: Joi.number().integer().positive().required() }), { source: "params" }), validate(statusBody), asyncHandler(async (req, res) => {
  const [row = {}] = await runSp(
    "EXEC dbo.sp_Doctor_UpdateAppointmentStatus @LoggedInUserId = :userId, @AppointmentId = :id, @Status = :status",
    { userId: req.user.id, id: req.params.id, status: req.body.status }
  );
  return success(res, { data: row, message: row.Message || "Appointment status updated." });
}));

// Documents the patient uploaded (jpg/png/pdf prescriptions, reports). The procedures check that the appointment belongs to this doctor;
// FilePath stays internal, the file is fetched through /download.
const appointmentParams = Joi.object({ id: Joi.number().integer().positive().required(), documentId: Joi.number().integer().positive() });
const withoutFilePath = ({ FilePath, ...row }) => row;
const getDocument = async (userId, id, documentId) => {
  const [doc] = await runSp("EXEC dbo.sp_Doctor_GetPatientDocumentById @LoggedInUserId = :userId, @AppointmentId = :id, @DocumentId = :documentId", { userId, id, documentId });
  if (!doc) throw new ApiError(404, "Document not found.");
  return doc;
};

router.get("/:id/documents", validate(appointmentParams, { source: "params" }), asyncHandler(async (req, res) => {
  const rows = await runSp("EXEC dbo.sp_Doctor_GetPatientDocuments @LoggedInUserId = :userId, @AppointmentId = :id", { userId: req.user.id, id: req.params.id });
  return success(res, { data: rows.map(withoutFilePath), message: `${rows.length} document(s) found.` });
}));

router.get("/:id/documents/:documentId", validate(appointmentParams, { source: "params" }), asyncHandler(async (req, res) => {
  return success(res, { data: withoutFilePath(await getDocument(req.user.id, req.params.id, req.params.documentId)), message: "OK" });
}));

router.get("/:id/documents/:documentId/download", validate(appointmentParams, { source: "params" }), asyncHandler(async (req, res, next) => {
  const { FilePath, FileName } = await getDocument(req.user.id, req.params.id, req.params.documentId);
  const absPath = path.resolve(UPLOAD_ROOT, FilePath || "");
  if (!absPath.startsWith(UPLOAD_ROOT + path.sep)) throw new ApiError(404, "Document file not found.");
  res.download(absPath, FileName, (err) => { if (err && !res.headersSent) next(new ApiError(404, "Document file not found on the server.")); });
}));

module.exports = router;
