const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const token = (sub, roleName) => `Bearer ${signToken({ sub, roleName })}`;
const doctor = token(9, "Doctor");
const patient = token(4, "Patient");
const api = (method, url, auth = doctor) => request(app)[method](`/api/v1${url}`).set("Authorization", auth);

describe("doctor prescriptions", () => {
  let query;
  beforeEach(() => { query = jest.spyOn(sequelize, "query").mockResolvedValue([{ StatusCode: 200, PrescriptionId: 7, Message: "OK" }]); });
  afterEach(() => jest.restoreAllMocks());
  const sent = (i = 0) => ({ sql: query.mock.calls[i][0], r: query.mock.calls[i][1].replacements });

  it("create: doctor id from the token, JSON lists stringified, key from the header", async () => {
    const res = await api("post", "/doctor-prescriptions").set("Idempotency-Key", "abc-1")
      .send({ patientId: 3, patientName: "Ravi", age: 40, gender: "Male", medicines: [{ drugName: "Dolo 650", dosage: "650 mg", sortOrder: 1 }], doctorId: 99 });
    expect(res.status).toBe(201);
    const { sql, r } = sent();
    expect(sql).toContain("EXEC dbo.sp_Doctor_CreatePrescription @LoggedInUserId = :LoggedInUserId");
    expect(r).toMatchObject({ LoggedInUserId: 9, PatientId: 3, PatientName: "Ravi", Age: 40, IdempotencyKey: "abc-1", AppointmentId: null, OverrideAllergyWarning: false });
    expect(r).not.toHaveProperty("RxNumber");
    expect(r).not.toHaveProperty("IpAddress");
    expect(JSON.parse(r.MedicinesJson)).toEqual([{ drugName: "Dolo 650", dosage: "650 mg", sortOrder: 1 }]);
    expect(r.LabsJson).toBeNull();
    expect(Object.values(r)).not.toContain(undefined);
  });

  it("create: makes an idempotency key when none is sent (the procedure requires one)", async () => {
    await api("post", "/doctor-prescriptions").send({ patientId: 3 });
    expect(sent().r.IdempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    await api("post", "/doctor-prescriptions").send({ patientId: 3, idempotencyKey: "from-body" });
    expect(sent(1).r.IdempotencyKey).toBe("from-body");
  });

  it("create: needs patientId, appointmentId or patientName; items need their name field; rejects bad values and non-doctors", async () => {
    expect((await api("post", "/doctor-prescriptions").send({ age: 40 })).status).toBe(422); // who is it for?
    expect((await api("post", "/doctor-prescriptions").send({ patientName: "Walk-in", medicines: [{ dosage: "5 mg" }] })).status).toBe(422); // drugName missing
    expect((await api("post", "/doctor-prescriptions").send({ patientName: "Walk-in", labs: [{ testCode: "CBC" }] })).status).toBe(422); // labName missing
    expect((await api("post", "/doctor-prescriptions").send({ patientId: 3, age: 500 })).status).toBe(422);
    expect((await api("post", "/doctor-prescriptions").send({ patientId: 3, medicines: "paracetamol" })).status).toBe(422);
    expect((await api("post", "/doctor-prescriptions", patient).send({ patientId: 3 })).status).toBe(403);
    expect((await request(app).post("/api/v1/doctor-prescriptions").send({ patientId: 3 })).status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it("items: only the database's allowed frequency, duration and lab priority; quantity > 0; sortOrder >= 1", async () => {
    const post = (body) => api("post", "/doctor-prescriptions").send({ patientName: "Walk-in", ...body });
    const med = (extra) => ({ medicines: [{ drugName: "Dolo 650", ...extra }] });
    expect((await post(med({ frequency: "1-0-1 (Twice daily)", duration: "5 Days", quantity: 10, sortOrder: 1 }))).status).toBe(201);
    expect((await post(med({ frequency: "SOS (As needed)", duration: "Continuous" }))).status).toBe(201);
    expect((await post(med({ frequency: "0-0-1 (Once daily)" }))).status).toBe(422);
    expect((await post(med({ duration: "4 Days" }))).status).toBe(422);
    expect((await post(med({ quantity: 0 }))).status).toBe(422);
    expect((await post(med({ sortOrder: 0 }))).status).toBe(422);
    expect((await post({ labs: [{ labName: "CBC", priority: "Routine" }] })).status).toBe(201);
    expect((await post({ labs: [{ labName: "CBC", priority: "Low" }] })).status).toBe(422);
  });

  it("options: the dropdown lists for the form (doctors only)", async () => {
    const res = await api("get", "/doctor-prescriptions/options");
    expect(res.status).toBe(200);
    expect(res.body.data.frequencies).toContain("1-0-1 (Twice daily)");
    expect(res.body.data.durations).toHaveLength(8);
    expect(res.body.data.labPriorities).toEqual(["Routine", "Urgent", "STAT"]);
    expect((await api("get", "/doctor-prescriptions/options", patient)).status).toBe(403);
  });

  it("vitals with units are cleaned to numbers", async () => {
    const res = await api("post", "/doctor-prescriptions").send({ patientName: "A", vitalsBp: "120/80 mmHg", vitalsPulse: "72 bpm", vitalsSpo2: "98%", vitalsTemp: "98.6 °F", vitalsRbs: "110 mg/dL", medicines: [{ drugName: "X" }] });
    expect(res.status).toBe(201);
    expect(sent().r).toMatchObject({ VitalsBp: "120/80", Pulse: 72, Spo2: 98, Temp: 98.6, RBS: 110 });
    expect((await api("post", "/doctor-prescriptions").send({ patientName: "A", vitalsPulse: "fast", medicines: [{ drugName: "X" }] })).status).toBe(422);
  });

  it("update: PUT /:id sends the id, priority and status", async () => {
    const res = await api("put", "/doctor-prescriptions/7").send({ diagnosis: "Viral fever", status: "Active", priority: "Urgent", labs: [{ labName: "CBC", testCode: "CBC" }] });
    expect(res.status).toBe(200);
    expect(sent().sql).toContain("sp_Doctor_UpdatePrescription");
    expect(sent().r).toMatchObject({ LoggedInUserId: 9, PrescriptionId: 7, Diagnosis: "Viral fever", Status: "Active", Priority: "Urgent" });
    expect(sent().r).not.toHaveProperty("AmendmentNote");
    expect(JSON.parse(sent().r.LabsJson)).toEqual([{ labName: "CBC", testCode: "CBC" }]);
  });

  it("list: filters go to the procedure; paging defaults to page 1 of 10; total from the count column", async () => {
    query.mockResolvedValue([{ PrescriptionId: 1, TotalCount: 25 }, { PrescriptionId: 2, TotalCount: 25 }]);
    const res = await api("get", "/doctor-prescriptions?search=ravi&status=Active&fromDate=01/11/2026&toDate=2026-11-30&patientId=3&sort=newest");
    expect(res.status).toBe(200);
    expect(sent().r).toMatchObject({ LoggedInUserId: 9, Search: "ravi", Status: "Active", FromDate: "2026-11-01", ToDate: "2026-11-30", PatientId: 3, DoctorId: null, Sort: "newest", Page: 1, PageSize: 10 });
    expect(res.body.meta).toMatchObject({ total: 25, page: 1, pageSize: 10, totalPages: 3 });
    expect((await api("get", "/doctor-prescriptions?fromDate=2026-11-20&toDate=2026-11-10")).status).toBe(422);
    expect((await api("get", "/doctor-prescriptions?pageSize=500")).status).toBe(422);
  });

  it("list: the extra result sets become meta, not fake prescriptions", async () => {
    query.mockResolvedValue([{ PrescriptionId: "3", PatientName: "Ramesh" }, { FilteredCount: 1 }, { OverallCount: 12 },
      { Total: 12, Active: 10, RefillDue: 0, TodayCount: 1, TotalMeds: 14 }]);
    const res = await api("get", "/doctor-prescriptions");
    expect(res.body.data).toEqual([{ PrescriptionId: "3", PatientName: "Ramesh" }]);
    expect(res.body.meta).toEqual({ total: 1, page: 1, pageSize: 10, totalPages: 1, overallTotal: 12,
      summary: { Total: 12, Active: 10, RefillDue: 0, TodayCount: 1, TotalMeds: 14 } });
    expect(res.body.message).toBe("1 prescription(s) found.");
  });

  it("presets and medicines search are not mistaken for an :id", async () => {
    query.mockResolvedValue([{ Name: "Fever" }]);
    expect((await api("get", "/doctor-prescriptions/presets?category=General")).status).toBe(200);
    expect(sent(0).sql).toContain("sp_Doctor_GetPrescriptionPresets");
    expect(sent(0).r).toEqual({ LoggedInUserId: 9, Category: "General" });
    expect((await api("get", "/doctor-prescriptions/medicines?q=para&inStockOnly=true")).status).toBe(200);
    expect(sent(1).sql).toContain("sp_Formulary_SearchMedicines");
    expect(sent(1).r).toEqual({ LoggedInUserId: 9, Q: "para", Limit: 20, Category: null, InStockOnly: true });
    expect((await api("get", "/doctor-prescriptions/medicines")).status).toBe(422); // q is required
  });

  it("get one: medicines, labs and diagnoses are put back under the prescription", async () => {
    query.mockResolvedValue([{ PrescriptionId: "3", PatientName: "Ramesh" }, { DrugName: "Dolo 650", SortOrder: 1 },
      { drugName: "Azithral", SortOrder: 2 }, { LabName: "CBC" }, { DiagnosisName: "Viral infection", IcdCode: "B34.9" }]);
    const res = await api("get", "/doctor-prescriptions/3");
    expect(res.body.data).toEqual({ PrescriptionId: "3", PatientName: "Ramesh",
      Medicines: [{ DrugName: "Dolo 650", SortOrder: 1 }, { drugName: "Azithral", SortOrder: 2 }],
      Labs: [{ LabName: "CBC" }], Diagnoses: [{ DiagnosisName: "Viral infection", IcdCode: "B34.9" }] });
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
  beforeEach(() => { query = jest.spyOn(sequelize, "query").mockResolvedValue([{ PrescriptionId: 7 }]); });
  afterEach(() => jest.restoreAllMocks());

  it("lists and reads only through the patient's own user id; doctors are refused", async () => {
    expect((await api("get", "/patient-prescriptions?page=2&pageSize=5", patient)).status).toBe(200);
    expect(query.mock.calls[0][0]).toContain("sp_GetPatientPrescriptions");
    expect(query.mock.calls[0][1].replacements).toEqual({ UserId: 4, Page: 2, PageSize: 5 });
    expect((await api("get", "/patient-prescriptions/7", patient)).status).toBe(200);
    expect(query.mock.calls[1][0]).toContain("sp_GetPatientPrescriptionById");
    expect(query.mock.calls[1][1].replacements).toEqual({ UserId: 4, PrescriptionId: 7 });
    expect((await api("get", "/patient-prescriptions", doctor)).status).toBe(403);
  });
});
