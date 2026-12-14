const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const token = (sub, roleName) => `Bearer ${signToken({ sub, roleName })}`;
const doctor = token(9, "Doctor");
const patient = token(4, "Patient");
const api = (method, url, auth = doctor) => request(app)[method](`/api/v1${url}`).set("Authorization", auth);
const med = { medicineId: 101, dosage: "1 tablet", frequency: "1-0-1", duration: "5 Days", instructions: "After food", prescribedQuantity: 10 };

describe("doctor prescriptions", () => {
  let query;
  beforeEach(() => { query = jest.spyOn(sequelize, "query").mockResolvedValue([{ PrescriptionId: 7, RxNumber: "RX-LH-2026-000007", AlreadyCreated: 0, AllergyWarning: 0 }]); });
  afterEach(() => jest.restoreAllMocks());
  const sent = (i = 0) => ({ sql: query.mock.calls[i][0], r: query.mock.calls[i][1].replacements });

  it("create: token id, JSON objects in the procedure's key names, priority defaults to Normal, key from the header", async () => {
    const res = await api("post", "/doctor-prescriptions").set("Idempotency-Key", "abc-1").send({
      patientId: 3, patientName: "Ravi", age: 40, gender: "Male", doctorId: 99,
      diagnoses: [{ icdCode: "J06.9", diagnosisName: "Acute URI" }],
      medicines: [{ medicineId: 101, dosage: "1 tablet", frequency: "1-0-1", duration: "5 Days", quantity: 10 }],
      labs: [{ labName: "Complete Blood Count", testCode: "CBC", priority: "Routine" }],
    });
    expect(res.status).toBe(201);
    expect(res.body.message).toBe("Prescription created.");
    expect(res.body.data).toMatchObject({ PrescriptionId: 7, RxNumber: "RX-LH-2026-000007" });
    const { sql, r } = sent();
    expect(sql).toContain("EXEC dbo.sp_Doctor_CreatePrescription @LoggedInUserId = :LoggedInUserId");
    expect(r).toMatchObject({ LoggedInUserId: 9, PatientId: 3, PatientName: "Ravi", Age: 40, IdempotencyKey: "abc-1", AppointmentId: null, Priority: "Normal", OverrideAllergyWarning: false });
    for (const gone of ["RxNumber", "IpAddress", "SignatureHash", "PrescriptionDate"]) expect(r).not.toHaveProperty(gone);
    expect(JSON.parse(r.DiagnosesJson)).toEqual({ diagnoses: [{ icdCode: "J06.9", diagnosis: "Acute URI" }] });
    expect(JSON.parse(r.MedicinesJson)).toEqual({ medicines: [{ medicineId: 101, dosage: "1 tablet", frequency: "1-0-1", duration: "5 Days", instructions: null, prescribedQuantity: 10 }] });
    expect(JSON.parse(r.LabsJson)).toEqual({ orderedLabs: [{ priority: "Routine", diagnosisLab: "Complete Blood Count", testCode: "CBC", instructions: null }] });
    expect(Object.values(r)).not.toContain(undefined);
  });

  it("create: orderedLabs works too, a key is made when none is sent", async () => {
    await api("post", "/doctor-prescriptions").send({ patientId: 3, orderedLabs: [{ diagnosisLab: "CBC", priority: "STAT" }], priority: "Urgent" });
    expect(sent().r.IdempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent().r.Priority).toBe("Urgent");
    expect(JSON.parse(sent().r.LabsJson).orderedLabs[0]).toMatchObject({ diagnosisLab: "CBC", priority: "STAT" });
    await api("post", "/doctor-prescriptions").send({ patientId: 3, medicines: [med], idempotencyKey: "from-body" });
    expect(sent(1).r.IdempotencyKey).toBe("from-body");
  });

  it("create: validation (patient, medicine or lab, medicineId, priority)", async () => {
    const bad = async (body) => (await api("post", "/doctor-prescriptions").send(body));
    expect((await bad({ age: 40, medicines: [med] })).status).toBe(422); // who is it for?
    const none = await bad({ patientId: 3, diagnoses: [{ diagnosisName: "Fever" }] });
    expect(none.status).toBe(422);
    expect(none.body.errors[0].message).toBe("At least one medicine or lab order is required.");
    const noId = await bad({ patientId: 3, medicines: [{ drugName: "Dolo", dosage: "5 mg" }] }); // frontend sent drugName, the procedure needs medicineId
    expect(noId.status).toBe(422);
    expect(noId.body.errors).toEqual([{ field: "medicines.0.medicineId", message: expect.stringMatching(/medicineId.*required/) }]);
    expect((await bad({ patientId: 3, labs: [{ testCode: "CBC" }] })).status).toBe(422); // lab name missing
    expect((await bad({ patientId: 3, labs: [{ labName: "CBC", priority: "Low" }] })).status).toBe(422);
    expect((await bad({ patientId: 3, medicines: [med], priority: "Routine" })).status).toBe(422);
    expect((await bad({ patientId: 3, medicines: [med], age: 500 })).status).toBe(422);
    expect((await bad({ patientId: 3, medicines: "paracetamol" })).status).toBe(422);
    expect((await api("post", "/doctor-prescriptions", patient).send({ patientId: 3, medicines: [med] })).status).toBe(403);
    expect((await request(app).post("/api/v1/doctor-prescriptions").send({ patientId: 3 })).status).toBe(401);
    expect(query).not.toHaveBeenCalled();
    for (const priority of ["Low", "Normal", "Urgent", "Emergency"]) expect((await bad({ patientId: 3, medicines: [med], priority })).status).toBe(201);
  });

  it("create: frequency and duration are free text (the procedure has no check)", async () => {
    expect((await api("post", "/doctor-prescriptions").send({ patientId: 3, medicines: [{ ...med, frequency: "1-0-1 (Twice daily)", duration: "10 Days" }] })).status).toBe(201);
  });

  it("create: allergy warning creates nothing and says so (409); resend with the override", async () => {
    query.mockResolvedValue([{ AllergyWarning: 1, WarningMessage: "Patient is allergic to Penicillin.", MatchedMedicine: "Amoxicillin" }]);
    const res = await api("post", "/doctor-prescriptions").send({ patientId: 3, medicines: [med] });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ success: false, message: "Patient is allergic to Penicillin.", data: { allergyWarning: true, matchedMedicine: "Amoxicillin" } });
    await api("post", "/doctor-prescriptions").send({ patientId: 3, medicines: [med], overrideAllergyWarning: true });
    expect(sent(1).r.OverrideAllergyWarning).toBe(true);
  });

  it("create: the same idempotency key again returns the existing prescription (200)", async () => {
    query.mockResolvedValue([{ PrescriptionId: 7, AlreadyCreated: 1 }]);
    const res = await api("post", "/doctor-prescriptions").set("Idempotency-Key", "k1").send({ patientId: 3, medicines: [med] });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe("This prescription was already created.");
    expect(res.body.data.PrescriptionId).toBe(7);
  });

  it("options: dropdown lists (doctors only)", async () => {
    const res = await api("get", "/doctor-prescriptions/options");
    expect(res.status).toBe(200);
    expect(res.body.data.priorities).toEqual(["Low", "Normal", "Urgent", "Emergency"]);
    expect(res.body.data.labPriorities).toEqual(["Routine", "Urgent", "STAT"]);
    expect(res.body.data.statuses).toContain("New");
    expect((await api("get", "/doctor-prescriptions/options", patient)).status).toBe(403);
  });

  it("vitals with units are cleaned to numbers and go in the procedure's names", async () => {
    const res = await api("post", "/doctor-prescriptions").send({ patientName: "A", vitalsBp: "120/80 mmHg", vitalsPulse: "72 bpm", vitalsSpo2: "98%", vitalsTemp: "98.6 °F", vitalsRbs: "110 mg/dL", vitalsBmi: 24.5, medicines: [med] });
    expect(res.status).toBe(201);
    expect(sent().r).toMatchObject({ VitalsBp: "120/80", Pulse: 72, Spo2: 98, Temp: 98.6, RBS: 110, BMI: 24.5 });
    expect((await api("post", "/doctor-prescriptions").send({ patientName: "A", vitalsPulse: "fast", medicines: [med] })).status).toBe(422);
  });

  it("update: not-sent lists stay NULL (keep), an empty list clears", async () => {
    const res = await api("put", "/doctor-prescriptions/7").send({ diagnosis: "Viral fever", status: "Active", priority: "Urgent", labs: [] });
    expect(res.status).toBe(200);
    expect(sent().sql).toContain("sp_Doctor_UpdatePrescription");
    expect(sent().r).toMatchObject({ LoggedInUserId: 9, PrescriptionId: 7, Diagnosis: "Viral fever", Status: "Active", Priority: "Urgent", MedicinesJson: null, DiagnosesJson: null });
    expect(JSON.parse(sent().r.LabsJson)).toEqual({ orderedLabs: [] });
    expect(sent().r).not.toHaveProperty("AmendmentNote");
    expect((await api("put", "/doctor-prescriptions/7").send({ medicines: [] })).status).toBe(200);
    expect(JSON.parse(sent(1).r.MedicinesJson)).toEqual({ medicines: [] });
  });

  it("list: two result sets become items + meta (counts and summary)", async () => {
    query.mockResolvedValue([
      { PrescriptionId: 3, RxNumber: "RX-1", PatientName: "Ramesh", FilteredCount: 25 }, { PrescriptionId: 2, RxNumber: "RX-0", PatientName: "Sita", FilteredCount: 25 },
      { TotalPrescriptions: 40, ActivePrescriptions: 30, RefillDue: 2, TodayIST: 5, TotalMedicineItems: 90 }]);
    const res = await api("get", "/doctor-prescriptions?search=ravi&status=Active&fromDate=01/11/2026&toDate=2026-11-30&patientId=3&sort=newest");
    expect(res.status).toBe(200);
    expect(sent().r).toMatchObject({ LoggedInUserId: 9, Search: "ravi", Status: "Active", FromDate: "2026-11-01", ToDate: "2026-11-30", PatientId: 3, DoctorId: null, Sort: "newest", Page: 1, PageSize: 10 });
    expect(res.body.data).toEqual([{ PrescriptionId: 3, RxNumber: "RX-1", PatientName: "Ramesh" }, { PrescriptionId: 2, RxNumber: "RX-0", PatientName: "Sita" }]);
    expect(res.body.meta).toEqual({ total: 25, page: 1, pageSize: 10, totalPages: 3, overallTotal: 40,
      summary: { Total: 40, Active: 30, RefillDue: 2, TodayCount: 5, TotalMeds: 90 } });
    expect((await api("get", "/doctor-prescriptions?fromDate=2026-11-20&toDate=2026-11-10")).status).toBe(422);
    expect((await api("get", "/doctor-prescriptions?pageSize=500")).status).toBe(422);
    expect((await api("get", "/doctor-prescriptions?status=New&category=Anything")).status).toBe(200);
  });

  it("presets nest their diagnoses and medicines; medicine search needs 2+ characters", async () => {
    query.mockResolvedValue([
      { PresetId: 1, PresetName: "Fever", Category: "General Medicine" }, { PresetId: 2, PresetName: "BP", Category: "Cardiology" },
      { PresetId: 1, PresetDiagnosisId: 5, IcdCode: "R50.9", DiagnosisName: "Fever" },
      { PresetId: 1, PresetMedicineId: 8, MedicineId: 101, medicine_name: "Dolo 650", Dosage: "1 tablet" }]);
    const p = await api("get", "/doctor-prescriptions/presets?category=General");
    expect(sent(0).sql).toContain("sp_Doctor_GetPrescriptionPresets");
    expect(sent(0).r).toEqual({ LoggedInUserId: 9, Category: "General" });
    expect(p.body.data).toHaveLength(2);
    expect(p.body.data[0]).toMatchObject({ PresetId: 1, Diagnoses: [{ IcdCode: "R50.9" }], Medicines: [{ MedicineId: 101 }] });
    expect(p.body.data[1]).toMatchObject({ Diagnoses: [], Medicines: [] });
    expect((await api("get", "/doctor-prescriptions/medicines?q=para&inStockOnly=true")).status).toBe(200);
    expect(sent(1).sql).toContain("sp_Formulary_SearchMedicines");
    expect(sent(1).r).toEqual({ Q: "para", Limit: 15, Category: null, InStockOnly: true }); // no user id: the procedure has no such parameter
    expect((await api("get", "/doctor-prescriptions/medicines?q=p")).status).toBe(422);
    expect((await api("get", "/doctor-prescriptions/medicines")).status).toBe(422);
  });

  it("get one: diagnoses, medicines, labs and audit are put back under the prescription", async () => {
    query.mockResolvedValue([
      { PrescriptionId: 3, PatientName: "Ramesh", DoctorDisplayName: "Dr. Rao" },
      { PrescriptionDiagnosisId: 1, IcdCode: "B34.9", DiagnosisName: "Viral infection", SortOrder: 1 },
      { id: 11, MedicineId: 101, medicine_name: "Dolo 650", dosage: "1 tablet", prescribed_quantity: 10 },
      { PrescriptionLabId: 4, Priority: "Routine", LabName: "CBC", TestCode: "CBC" },
      { PrescriptionAuditId: 9, Action: "Created", ByUserId: 9 }]);
    const res = await api("get", "/doctor-prescriptions/3");
    expect(res.body.data).toEqual({ PrescriptionId: 3, PatientName: "Ramesh", DoctorDisplayName: "Dr. Rao",
      Diagnoses: [{ PrescriptionDiagnosisId: 1, IcdCode: "B34.9", DiagnosisName: "Viral infection", SortOrder: 1 }],
      Medicines: [{ id: 11, MedicineId: 101, medicine_name: "Dolo 650", dosage: "1 tablet", prescribed_quantity: 10 }],
      Labs: [{ PrescriptionLabId: 4, Priority: "Routine", LabName: "CBC", TestCode: "CBC" }],
      Audit: [{ PrescriptionAuditId: 9, Action: "Created", ByUserId: 9 }] });
    query.mockResolvedValue([]);
    expect((await api("get", "/doctor-prescriptions/3")).status).toBe(404);
  });

  it("one prescription, cancel, refill, delete", async () => {
    expect((await api("get", "/doctor-prescriptions/7")).status).toBe(200);
    expect(sent(0).sql).toContain("sp_Doctor_GetPrescriptionById");
    expect((await api("post", "/doctor-prescriptions/7/cancel").send({ reason: "Wrong patient" })).status).toBe(200);
    expect(sent(1).r).toEqual({ LoggedInUserId: 9, PrescriptionId: 7, Reason: "Wrong patient" });
    expect((await api("post", "/doctor-prescriptions/7/refill")).status).toBe(201);
    expect(sent(2).sql).toContain("sp_Doctor_RefillPrescription");
    expect((await api("delete", "/doctor-prescriptions/7")).status).toBe(200);
    expect(sent(3).r).toEqual({ LoggedInUserId: 9, PrescriptionId: 7, Reason: null });
    expect((await api("get", "/doctor-prescriptions/abc")).status).toBe(422);
  });

  it("the procedures' THROW numbers become HTTP statuses", async () => {
    const throws = (number, message) => query.mockRejectedValue(Object.assign(new Error("db"), { original: { number, message } }));
    for (const [number, message, status] of [[51003, "Invalid priority.", 400], [51005, "At least one medicine or lab order is required.", 400],
      [51007, "Invalid or inactive medicine ID.", 400], [51103, "Cannot amend after dispensing has started.", 409], [51202, "Cross-doctor access is not enabled.", 403]]) {
      throws(number, message);
      const res = await api("get", "/doctor-prescriptions/7");
      expect([res.status, res.body.message]).toEqual([status, message]);
    }
  });

  it("a THROW like \"403: Access denied...\" keeps its status and loses the number prefix", async () => {
    query.mockRejectedValue(Object.assign(new Error("db"), { original: { number: 51000, message: "403: Access denied. Prescription belongs to another doctor." } }));
    const res = await api("get", "/doctor-prescriptions/7");
    expect(res.status).toBe(403);
    expect(res.body.message).toBe("Access denied. Prescription belongs to another doctor.");
  });

  it("procedure failures become API errors", async () => {
    query.mockResolvedValue([{ StatusCode: 404, Message: "Prescription not found." }]);
    const res = await api("get", "/doctor-prescriptions/7");
    expect(res.status).toBe(404);
    expect(res.body.message).toBe("Prescription not found.");
  });
});

describe("patient prescriptions", () => {
  let query;
  beforeEach(() => { query = jest.spyOn(sequelize, "query").mockResolvedValue([{ PrescriptionId: 7, TotalRecords: 12 }]); });
  afterEach(() => jest.restoreAllMocks());

  it("lists and reads only through the patient's own user id; doctors are refused", async () => {
    const list = await api("get", "/patient-prescriptions?page=2&pageSize=5", patient);
    expect(list.status).toBe(200);
    expect(list.body.data).toEqual([{ PrescriptionId: 7 }]);
    expect(list.body.meta).toMatchObject({ total: 12, page: 2, pageSize: 5, totalPages: 3 });
    expect(query.mock.calls[0][0]).toContain("sp_GetPatientPrescriptions");
    expect(query.mock.calls[0][1].replacements).toEqual({ UserId: 4, Page: 2, PageSize: 5 });
    query.mockResolvedValue([{ PrescriptionId: 7, DoctorName: "Dr. Rao", IsReadOnly: 0 }, { PrescriptionId: 7, IcdCode: "J06.9", DiagnosisName: "URI" },
      { PrescriptionDetailId: 1, MedicineId: 101, MedicineName: "Dolo 650", dosage: "1 tablet" }, { PrescriptionLabId: 2, LabName: "CBC" }]);
    const one = await api("get", "/patient-prescriptions/7", patient);
    expect(one.status).toBe(200);
    expect(one.body.data).toMatchObject({ DoctorName: "Dr. Rao", Diagnoses: [{ IcdCode: "J06.9" }], Medicines: [{ MedicineName: "Dolo 650" }], Labs: [{ LabName: "CBC" }] });
    expect(query.mock.calls[1][0]).toContain("sp_GetPatientPrescriptionById");
    expect(query.mock.calls[1][1].replacements).toEqual({ UserId: 4, PrescriptionId: 7 });
    expect((await api("get", "/patient-prescriptions", doctor)).status).toBe(403);
  });
});

describe("doctor: patient prescription history", () => {
  afterEach(() => jest.restoreAllMocks());
  it("passes doctor, patient and paging to the SP and shapes the list", async () => {
    const query = jest.spyOn(sequelize, "query").mockResolvedValue([{ PrescriptionId: 7, TotalRecords: 12 }]);
    const res = await api("get", "/doctor-prescriptions/patients/9/history?page=2&pageSize=5");
    expect(res.status).toBe(200);
    expect(query.mock.calls[0][0]).toMatch(/sp_Doctor_GetPatientPrescriptionHistory/);
    expect(query.mock.calls[0][1].replacements).toMatchObject({ LoggedInUserId: 9, PatientId: 9, Page: 2, PageSize: 5 });
    expect(res.body.meta).toMatchObject({ total: 12, page: 2, pageSize: 5, totalPages: 3 });
    expect(res.body.data).toEqual([{ PrescriptionId: 7 }]);
  });
  it("Doctor only", async () => {
    expect((await api("get", "/doctor-prescriptions/patients/9/history", patient)).status).toBe(403);
  });
});
