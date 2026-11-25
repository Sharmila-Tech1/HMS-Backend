const { runSp } = require("../../utils/sp");
const { ApiError } = require("../../middleware/error.middleware");

// The DB team's prescription procedures, called as they are. The signed-in user's id always comes from the token.
//   Doctor:  sp_Doctor_CreatePrescription / UpdatePrescription / GetPrescriptions / GetPrescriptionById / CancelPrescription /
//            RefillPrescription / DeletePrescription / GetPrescriptionPresets, sp_Formulary_SearchMedicines  (@LoggedInUserId)
//   Patient: sp_GetPatientPrescriptions / sp_GetPatientPrescriptionById  (@UserId)
// call() builds "EXEC dbo.<sp> @A = :A, @B = :B"; names are fixed in this file (never from the client). Missing values go as NULL.
async function call(sp, params) {
  const p = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, v ?? null]));
  return runSp(`EXEC dbo.${sp} ${Object.keys(p).map((k) => `@${k} = :${k}`).join(", ")}`, p);
}
const first = async (promise) => (await promise)[0];

// The three detail lists go to the procedures as a JSON object holding an array, with the key names the procedures read
// (confirmed by the DB team). Not sent (NULL) = keep the old rows on update; an empty list clears them.
// The frontend field names are accepted as aliases (labName, diagnosisName, quantity...).
const wrap = (key, list, row) => (list == null ? null : JSON.stringify({ [key]: list.map(row) }));
const diagnosesJson = (l) => wrap("diagnoses", l, (d) => ({ icdCode: d.icdCode ?? d.code ?? null, diagnosis: d.diagnosis ?? d.diagnosisName ?? d.medicalCondition ?? d.name }));
const medicinesJson = (l) => wrap("medicines", l, (m) => ({
  medicineId: m.medicineId, dosage: m.dosage ?? null, frequency: m.frequency ?? null, duration: m.duration ?? null,
  instructions: m.instructions ?? null, prescribedQuantity: m.prescribedQuantity ?? m.quantity ?? null,
}));
const labsJson = (l) => wrap("orderedLabs", l, (x) => ({
  priority: x.priority ?? null, diagnosisLab: x.diagnosisLab ?? x.labName ?? x.testName, testCode: x.testCode ?? null, instructions: x.instructions ?? null,
}));

// The "get one" procedures return several result sets that arrive as one flat list: the prescription (first row), then diagnoses,
// medicines, labs and (doctor only) the audit trail. Put the lists back under the prescription. Rows are told apart by their id/name column.
// ponytail: matched on column names (any letter case); anything else lands in "Other" so nothing is lost.
const has = (row, ...names) => Object.keys(row).some((k) => names.includes(k.toLowerCase()));
function withDetails([header, ...rest]) {
  if (!header) throw new ApiError(404, "Prescription not found.");
  const out = { ...header, Diagnoses: [], Medicines: [], Labs: [], Audit: [] };
  for (const row of rest) {
    if (has(row, "prescriptionauditid")) out.Audit.push(row);
    else if (has(row, "prescriptionlabid", "labname")) out.Labs.push(row);
    else if (has(row, "medicineid", "medicine_name", "medicinename", "prescriptiondetailid")) out.Medicines.push(row);
    else if (has(row, "diagnosisname", "icdcode")) out.Diagnoses.push(row);
    else (out.Other ||= []).push(row);
  }
  return out;
}

// The fields create and update share, in the procedures' parameter names (the request body keeps the vitals* names).
const clinical = (b) => ({
  Priority: b.priority, Category: b.category, PatientName: b.patientName, UHID: b.uhid, Age: b.age, Gender: b.gender, Phone: b.phone,
  ChiefComplaints: b.chiefComplaints, ClinicalObservations: b.clinicalObservations, Diagnosis: b.diagnosis,
  VitalsBp: b.vitalsBp, Pulse: b.vitalsPulse, Spo2: b.vitalsSpo2, Temp: b.vitalsTemp,
  Weight: b.vitalsWeight, Height: b.vitalsHeight, BMI: b.vitalsBmi, RBS: b.vitalsRbs,
  GeneralAdvice: b.generalAdvice, FollowUpDays: b.followUpDays, FollowUpText: b.followUpText, FollowUpDate: b.followUpDate,
  AdviceLanguage: b.adviceLanguage, DiagnosesJson: diagnosesJson(b.diagnoses), MedicinesJson: medicinesJson(b.medicines), LabsJson: labsJson(b.labs ?? b.orderedLabs),
});

const create = (userId, b, idempotencyKey) => first(call("sp_Doctor_CreatePrescription", {
  LoggedInUserId: userId, PatientId: b.patientId, AppointmentId: b.appointmentId, ...clinical(b), Priority: b.priority ?? "Normal",
  IdempotencyKey: idempotencyKey, OverrideAllergyWarning: b.overrideAllergyWarning ?? false,
}));

const update = (userId, id, b) => first(call("sp_Doctor_UpdatePrescription", {
  LoggedInUserId: userId, PrescriptionId: id, ...clinical(b), Status: b.status,
}));

// Search, filters, sort and paging all run in the procedure.
const list = (userId, q) => call("sp_Doctor_GetPrescriptions", {
  LoggedInUserId: userId, Search: q.search, Status: q.status, Category: q.category, FromDate: q.fromDate, ToDate: q.toDate,
  PatientId: q.patientId, DoctorId: q.doctorId, Sort: q.sort, Page: q.page, PageSize: q.pageSize,
});
const getOne = async (userId, id) => withDetails(await call("sp_Doctor_GetPrescriptionById", { LoggedInUserId: userId, PrescriptionId: id }));
const cancel = (userId, id, reason) => first(call("sp_Doctor_CancelPrescription", { LoggedInUserId: userId, PrescriptionId: id, Reason: reason }));
const refill = (userId, id) => first(call("sp_Doctor_RefillPrescription", { LoggedInUserId: userId, PrescriptionId: id }));
const remove = (userId, id, reason) => first(call("sp_Doctor_DeletePrescription", { LoggedInUserId: userId, PrescriptionId: id, Reason: reason }));
// Three result sets (presets, their diagnoses, their medicines) come back flat; nest the lists under each preset.
async function presets(userId, category) {
  const rows = await call("sp_Doctor_GetPrescriptionPresets", { LoggedInUserId: userId, Category: category });
  const byId = new Map(rows.filter((r) => "PresetName" in r).map((r) => [r.PresetId, { ...r, Diagnoses: [], Medicines: [] }]));
  for (const r of rows) {
    const p = byId.get(r.PresetId);
    if (p && "PresetDiagnosisId" in r) p.Diagnoses.push(r);
    else if (p && "PresetMedicineId" in r) p.Medicines.push(r);
  }
  return [...byId.values()];
}
// sp_Formulary_SearchMedicines takes no user id (confirmed by the DB team): @Q, @Limit, @Category, @InStockOnly.
const searchMedicines = (q) => call("sp_Formulary_SearchMedicines", { Q: q.q, Limit: q.limit, Category: q.category, InStockOnly: q.inStockOnly });

// Every doctor's prescriptions for one patient (the DB checks the doctor may see this patient).
const patientHistory = (userId, patientId, q) => call("sp_Doctor_GetPatientPrescriptionHistory", { LoggedInUserId: userId, PatientId: patientId, Page: q.page, PageSize: q.pageSize });
const patientList = (userId, q) => call("sp_GetPatientPrescriptions", { UserId: userId, Page: q.page, PageSize: q.pageSize });
const patientGetOne = async (userId, id) => withDetails(await call("sp_GetPatientPrescriptionById", { UserId: userId, PrescriptionId: id }));

module.exports = { create, update, list, getOne, cancel, refill, remove, presets, searchMedicines, patientList, patientGetOne, patientHistory };
