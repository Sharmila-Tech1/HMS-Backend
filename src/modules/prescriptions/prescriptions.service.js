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

// The three detail lists are sent to the procedures as JSON text.
const json = (v) => (v === undefined || v === null ? null : JSON.stringify(v));

// The Rx number is the printed prescription id. ponytail: made here like the patient MRN (base-36 timestamp); let the SP generate it if the DB team prefers.
const newRxNumber = () => `RX${Date.now().toString(36).toUpperCase()}`;

// The "get one" procedures return several result sets that arrive as one flat list: the prescription (first row), then its medicines,
// lab orders and diagnoses. Put the lists back under the prescription. Rows are told apart by their name column.
// ponytail: matched on the name columns (drugName / labName / diagnosisName, any letter case); anything else lands in "Other" so nothing is lost.
const has = (row, ...names) => Object.keys(row).some((k) => names.includes(k.toLowerCase()));
function withDetails([header, ...rest]) {
  if (!header) throw new ApiError(404, "Prescription not found.");
  const out = { ...header, Medicines: [], Labs: [], Diagnoses: [] };
  for (const row of rest) {
    if (has(row, "drugname", "medicinename")) out.Medicines.push(row);
    else if (has(row, "labname", "testname")) out.Labs.push(row);
    else if (has(row, "diagnosisname", "icdcode")) out.Diagnoses.push(row);
    else (out.Other ||= []).push(row);
  }
  return out;
}

const create = (userId, b, ipAddress, idempotencyKey) => first(call("sp_Doctor_CreatePrescription", {
  LoggedInUserId: userId, RxNumber: b.rxNumber ?? newRxNumber(), AppointmentId: b.appointmentId, PatientId: b.patientId, UHID: b.uhid,
  PatientName: b.patientName, Age: b.age, Gender: b.gender, Phone: b.phone, Category: b.category, PrescriptionDate: b.prescriptionDate,
  ChiefComplaints: b.chiefComplaints, ClinicalObservations: b.clinicalObservations, Diagnosis: b.diagnosis,
  VitalsBp: b.vitalsBp, VitalsPulse: b.vitalsPulse, VitalsSpo2: b.vitalsSpo2, VitalsTemp: b.vitalsTemp,
  VitalsWeight: b.vitalsWeight, VitalsHeight: b.vitalsHeight, VitalsBmi: b.vitalsBmi, VitalsRbs: b.vitalsRbs,
  GeneralAdvice: b.generalAdvice, FollowUpDays: b.followUpDays, FollowUpText: b.followUpText, FollowUpDate: b.followUpDate,
  AdviceLanguage: b.adviceLanguage, SourcePrescriptionId: b.sourcePrescriptionId, IsDigitallySigned: b.isDigitallySigned ?? false,
  SignatureHash: b.signatureHash, CertificateFingerprint: b.certificateFingerprint, VerificationCode: b.verificationCode,
  IpAddress: ipAddress, DiagnosesJson: json(b.diagnoses), MedicinesJson: json(b.medicines), LabsJson: json(b.labs),
  IdempotencyKey: idempotencyKey, OverrideAllergyWarning: b.overrideAllergyWarning ?? false,
}));

const update = (userId, id, b, ipAddress) => first(call("sp_Doctor_UpdatePrescription", {
  LoggedInUserId: userId, PrescriptionId: id, PatientName: b.patientName, Age: b.age, Gender: b.gender, Phone: b.phone,
  Category: b.category, ChiefComplaints: b.chiefComplaints, ClinicalObservations: b.clinicalObservations, Diagnosis: b.diagnosis,
  VitalsBp: b.vitalsBp, VitalsPulse: b.vitalsPulse, VitalsSpo2: b.vitalsSpo2, VitalsTemp: b.vitalsTemp,
  VitalsWeight: b.vitalsWeight, VitalsHeight: b.vitalsHeight, VitalsBmi: b.vitalsBmi, VitalsRbs: b.vitalsRbs,
  GeneralAdvice: b.generalAdvice, FollowUpDays: b.followUpDays, FollowUpText: b.followUpText, FollowUpDate: b.followUpDate,
  AdviceLanguage: b.adviceLanguage, Status: b.status, DiagnosesJson: json(b.diagnoses), MedicinesJson: json(b.medicines),
  LabsJson: json(b.labs), OverrideAllergyWarning: b.overrideAllergyWarning ?? false, IpAddress: ipAddress, AmendmentNote: b.amendmentNote,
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
const presets = (userId, category) => call("sp_Doctor_GetPrescriptionPresets", { LoggedInUserId: userId, Category: category });
const searchMedicines = (userId, q) => call("sp_Formulary_SearchMedicines", {
  LoggedInUserId: userId, Q: q.q, Limit: q.limit, Category: q.category, InStockOnly: q.inStockOnly,
});

const patientList = (userId, q) => call("sp_GetPatientPrescriptions", { UserId: userId, Page: q.page, PageSize: q.pageSize });
const patientGetOne = async (userId, id) => withDetails(await call("sp_GetPatientPrescriptionById", { UserId: userId, PrescriptionId: id }));

module.exports = { create, update, list, getOne, cancel, refill, remove, presets, searchMedicines, patientList, patientGetOne };
