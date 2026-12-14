const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const admin = `Bearer ${signToken({ sub: 2, roleName: "Admin" })}`;
const call = (method, path, body) => request(app)[method](`/api/v1${path}`).set("Authorization", admin).send(body);

describe("Admin validations", () => {
  beforeEach(() => jest.spyOn(sequelize, "query").mockResolvedValue([{ StatusCode: 200, Message: "Done." }]));
  afterEach(() => jest.restoreAllMocks());

  const profile = { firstName: "Asha", phone: "9876543210", designation: "Hospital Administrator", department: "Radiology & Imaging" };

  it("admin profile accepts a normal form", async () => {
    expect((await call("put", "/admin-profile", profile)).status).toBe(200);
  });

  it.each([
    [{ ...profile, firstName: "R2D2" }, "firstName"],
    [{ ...profile, phone: "999" }, "phone"],
    [{ ...profile, designation: "<script>alert(1)</script>" }, "designation"],
    [{ ...profile, department: "x".repeat(101) }, "department"],
    [{ ...profile, email: "not-an-email" }, "email"],
    [{ phone: "9876543210" }, "firstName"],
  ])("admin profile refuses %j", async (body, field) => {
    const res = await call("put", "/admin-profile", body);
    expect(res.status).toBe(422);
    expect(res.body.errors.map((e) => e.field)).toContain(field);
  });

  it.each([
    "2026-13-45T10:00", "2026-02-30T10:00", "2026-12-01T25:00", "2026-12-01T10:75", "01-12-2026 10:30",
  ])("appointment time %s is refused", async (when) => {
    expect((await call("patch", "/admin/appointments/5/reschedule", { newAppointmentDateTime: when })).status).toBe(422);
    expect((await call("post", "/admin/appointments", { doctorId: 1, patientId: 3, appointmentDateTime: when })).status).toBe(422);
  });

  it("appointment ids, status and filters are checked", async () => {
    expect((await call("get", "/admin/appointments/0")).status).toBe(422);
    expect((await call("patch", "/admin/appointments/5/status", { status: "Done" })).status).toBe(422);
    expect((await call("get", "/admin/appointments?fromDate=2026-12-10&toDate=2026-12-01")).status).toBe(422);
    expect((await call("get", "/admin/appointments?pageSize=500")).status).toBe(422);
  });

  it("patient and doctor lookups accept an id or username only", async () => {
    expect((await call("get", "/admin-profile/patients/99999999999999999999")).status).toBe(422);
    expect((await call("get", "/admin-profile/patients/ab")).status).toBe(422);
    expect((await call("get", "/admin-profile/doctors?pageSize=0")).status).toBe(422);
  });

  it("staff patient update uses the strict patient rules", async () => {
    const res = await call("put", "/admin-profile/patients/8", { firstName: "Ravi", phone: "abc", gender: "Male", dateOfBirth: "1850-01-01", bloodGroup: "O+", address: "Hyd" });
    expect(res.status).toBe(422);
    expect(res.body.errors.map((e) => e.field)).toEqual(expect.arrayContaining(["phone", "dateOfBirth"]));
  });
});
