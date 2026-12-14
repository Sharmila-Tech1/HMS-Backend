const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const doctor = `Bearer ${signToken({ sub: 9, roleName: "Doctor" })}`;
const patient = `Bearer ${signToken({ sub: 4, roleName: "Patient" })}`;
const call = (method, path, body, who = doctor) => request(app)[method](`/api/v1${path}`).set("Authorization", who).send(body);
const fields = (res) => res.body.errors.map((e) => e.field);

describe("Doctor validations", () => {
  beforeEach(() => jest.spyOn(sequelize, "query").mockResolvedValue([{ PrescriptionId: 5, Message: "Done." }]));
  afterEach(() => jest.restoreAllMocks());

  const rx = { patientName: "Ravi Kumar", phone: "9876543210", diagnosis: "Fever", vitalsBp: "120/80", vitalsPulse: 72, followUpDays: 5, medicines: [{ medicineId: 1, dosage: "500mg" }] };

  it("a normal prescription goes through", async () => {
    expect((await call("post", "/doctor-prescriptions", rx)).status).toBe(201);
  });

  it.each([
    [{ patientName: "<b>x</b>" }, "patientName"],
    [{ phone: "999" }, "phone"],
    [{ vitalsPulse: 7200 }, "vitalsPulse"],
    [{ vitalsSpo2: 150 }, "vitalsSpo2"],
    [{ vitalsTemp: 5 }, "vitalsTemp"],
    [{ vitalsWeight: 0 }, "vitalsWeight"],
    [{ vitalsHeight: 900 }, "vitalsHeight"],
    [{ vitalsBp: "80/120" }, "vitalsBp"],
    [{ vitalsBp: "abc" }, "vitalsBp"],
    [{ age: 200 }, "age"],
    [{ gender: "M" }, "gender"],
    [{ followUpDate: "2020-01-01" }, "followUpDate"],
    [{ followUpDays: -1 }, "followUpDays"],
    [{ medicines: [{ medicineId: 1 }, { medicineId: 1 }] }, "medicines.1"],
    [{ medicines: [{ dosage: "5mg" }] }, "medicines.0.medicineId"],
    [{ medicines: [{ medicineId: 1, prescribedQuantity: 0 }] }, "medicines.0.prescribedQuantity"],
    [{ medicines: [], labs: [] }, ""],
    [{ labs: [{ labName: "CBC", priority: "Whenever" }] }, "labs.0.priority"],
    [{ patientId: 0 }, "patientId"],
  ])("prescription %j is refused", async (change, field) => {
    const res = await call("post", "/doctor-prescriptions", { ...rx, ...change });
    expect(res.status).toBe(422);
    expect(fields(res)).toContain(field);
  });

  it("a prescription needs a patient and at least one order", async () => {
    expect((await call("post", "/doctor-prescriptions", { diagnosis: "x", medicines: [{ medicineId: 1 }] })).status).toBe(422);
    expect((await call("post", "/doctor-prescriptions", { patientName: "Ravi", diagnosis: "x" })).status).toBe(422);
  });

  it("ids, filters, reasons and the idempotency key are checked", async () => {
    expect((await call("get", "/doctor-prescriptions/0")).status).toBe(422);
    expect((await call("put", "/doctor-prescriptions/5", { status: "Done" })).status).toBe(422);
    expect((await call("post", "/doctor-prescriptions/5/cancel", { reason: "x".repeat(501) })).status).toBe(422);
    expect((await call("get", "/doctor-prescriptions?fromDate=2026-12-10&toDate=2026-12-01")).status).toBe(422);
    expect((await call("get", "/doctor-prescriptions?pageSize=500")).status).toBe(422);
    expect((await call("get", "/doctor-prescriptions/medicines?q=a")).status).toBe(422);
    expect((await call("get", "/doctor-prescriptions/patients/abc/history")).status).toBe(422);
    const res = await request(app).post("/api/v1/doctor-prescriptions").set("Authorization", doctor).set("Idempotency-Key", "k".repeat(101)).send(rx);
    expect(res.status).toBe(422);
  });

  it("a patient token cannot use doctor routes", async () => {
    expect((await call("post", "/doctor-prescriptions", rx, patient)).status).toBe(403);
    expect((await call("get", "/doctor-appointments", undefined, patient)).status).toBe(403);
  });

  it("appointment list, ids and document ids are checked", async () => {
    expect((await call("get", "/doctor-appointments?fromDate=2026-12-10&toDate=2026-12-01")).status).toBe(422);
    expect((await call("get", "/doctor-appointments?status=Done")).status).toBe(422);
    expect((await call("get", "/doctor-appointments?sort=sideways")).status).toBe(422);
    expect((await call("get", "/doctor-appointments?date=31/02/2026")).status).toBe(422);
    expect((await call("get", "/doctor-appointments/0")).status).toBe(422);
    expect((await call("get", "/doctor-appointments/5/documents/0")).status).toBe(422);
  });

  it("own profile update refuses bad values", async () => {
    const body = { firstName: "Asha", gender: "Female", departmentId: 2, yearsOfExperience: 5, qualificationDegree: "MBBS", phone: "9876543210", email: "a@b.com", consultationFee: 300 };
    expect((await call("put", "/doctor-profile", { ...body, phone: "abc" })).status).toBe(422);
    expect((await call("put", "/doctor-profile", { ...body, firstName: "R2D2" })).status).toBe(422);
    expect((await call("put", "/doctor-profile", { ...body, opdStartTime: "10:00", opdEndTime: "09:00" })).status).toBe(422);
    expect((await call("put", "/doctor-profile", { ...body, dateOfJoining: "2026-05-01", endOfWorkingDate: "2026-01-01" })).status).toBe(422);
    expect((await call("put", "/doctor-profile", { ...body, consultationFee: 10000000 })).status).toBe(422);
  });
});
