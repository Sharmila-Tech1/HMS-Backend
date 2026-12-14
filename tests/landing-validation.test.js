const request = require("supertest");
const { sequelize } = require("../src/config/database");
const app = require("../src/app");

const post = (body) => request(app).post("/api/v1/patient-appointments/book-from-landing").send(body);
const fields = (res) => res.body.errors.map((e) => e.field);
const inDays = (n) => new Date(Date.now() + (330 + n * 1440) * 60000).toISOString().slice(0, 16);

describe("Landing page validations (no login)", () => {
  beforeEach(() => jest.spyOn(sequelize, "query").mockResolvedValue([{ Message: "Booked." }]));
  afterEach(() => jest.restoreAllMocks());

  const good = () => ({ fullName: "Ravi Kumar", email: "Ravi@Mail.com", phone: "+91 98765 43210", dateOfBirth: "1990-05-20", gender: "Male",
    doctorId: 3, departmentId: 2, appointmentDateTime: inDays(3), reason: "Fever since 2 days" });

  it("a normal booking works without a token", async () => {
    expect((await post(good())).status).toBe(201);
  });

  it.each([
    [{ fullName: "" }, "fullName"], [{ fullName: undefined }, "fullName"], [{ fullName: "R2D2" }, "fullName"], [{ fullName: "<b>x</b>" }, "fullName"],
    [{ email: "nope" }, "email"], [{ phone: "999" }, "phone"], [{ phone: undefined }, "phone"],
    [{ dateOfBirth: "2999-01-01" }, "dateOfBirth"], [{ dateOfBirth: "1850-01-01" }, "dateOfBirth"], [{ dateOfBirth: undefined }, "dateOfBirth"],
    [{ gender: "X" }, "gender"], [{ doctorId: 0 }, "doctorId"], [{ doctorId: undefined }, "doctorId"], [{ departmentId: -1 }, "departmentId"],
    [{ appointmentDateTime: "2026-13-45T10:00" }, "appointmentDateTime"], [{ appointmentDateTime: "tomorrow" }, "appointmentDateTime"],
    [{ appointmentDateTime: "2020-01-01T10:00" }, "appointmentDateTime"], [{ appointmentDateTime: inDays(400) }, "appointmentDateTime"],
    [{ appointmentDateTime: undefined }, "appointmentDateTime"], [{ reason: "<script>" }, "reason"], [{ reason: "x".repeat(501) }, "reason"],
  ])("%j is refused", async (change, field) => {
    const res = await post({ ...good(), ...change });
    expect(res.status).toBe(422);
    expect(fields(res)).toContain(field);
  });

  it("public doctor and slot routes check their inputs", async () => {
    const get = (p) => request(app).get(`/api/v1/patient-appointments${p}`);
    expect((await get("/landing-doctors")).status).toBe(200);
    expect((await get("/landing-doctors?departmentId=abc")).status).toBe(422);
    expect((await get("/landing-doctors/0/slots?date=2026-12-01")).status).toBe(422);
    expect((await get("/landing-doctors/3/slots")).status).toBe(422);
    expect((await get("/landing-doctors/3/slots?date=2026-02-30")).status).toBe(422);
    expect((await get("/landing-doctors/3/slots?date=2026-12-01")).status).toBe(200);
  });

  it("the patient-only routes still need a login", async () => {
    expect((await request(app).get("/api/v1/patient-appointments")).status).toBe(401);
  });
});
