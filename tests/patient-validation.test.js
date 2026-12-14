const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const patient = `Bearer ${signToken({ sub: 4, roleName: "Patient" })}`;
const doctor = `Bearer ${signToken({ sub: 9, roleName: "Doctor" })}`;
const call = (method, path, body, who = patient) => request(app)[method](`/api/v1${path}`).set("Authorization", who).send(body);
const fields = (res) => res.body.errors.map((e) => e.field);
const pub = (method, path, body) => request(app)[method](`/api/v1${path}`).send(body);

describe("Patient validations", () => {
  beforeEach(() => jest.spyOn(sequelize, "query").mockResolvedValue([{ StatusCode: 200, Message: "Done.", FilePath: "x" }]));
  afterEach(() => jest.restoreAllMocks());

  const profile = { firstName: "Ravi", phone: "9876543210", gender: "Male", dateOfBirth: "1990-05-01", bloodGroup: "O+", address: "Hyderabad" };

  it.each([
    [{ firstName: "R2D2" }, "firstName"],
    [{ phone: "999" }, "phone"],
    [{ gender: "M" }, "gender"],
    [{ dateOfBirth: "2999-01-01" }, "dateOfBirth"],
    [{ dateOfBirth: "1850-01-01" }, "dateOfBirth"],
    [{ dateOfBirth: "31/02/1990" }, "dateOfBirth"],
    [{ bloodGroup: "C+" }, "bloodGroup"],
    [{ address: "" }, "address"],
    [{ height: 0 }, "height"],
    [{ height: 400 }, "height"],
    [{ weight: 900 }, "weight"],
    [{ email: "nope" }, "email"],
    [{ relativeName: "Sita 2" }, "relativeName"],
    [{ relativePhone: "abc" }, "relativePhone"],
    [{ allergies: "x".repeat(1001) }, "allergies"],
  ])("profile %j is refused", async (change, field) => {
    const res = await call("put", "/patient-profile", { ...profile, ...change });
    expect(res.status).toBe(422);
    expect(fields(res)).toContain(field);
  });

  it("a good profile goes through, and only a Patient may use it", async () => {
    expect((await call("put", "/patient-profile", profile)).status).toBe(200);
    expect((await call("put", "/patient-profile", profile, doctor)).status).toBe(403);
    expect((await request(app).put("/api/v1/patient-profile").send(profile)).status).toBe(401);
  });

  it("registration refuses weak passwords, bad usernames and missing relative details", async () => {
    const form = { ...profile, username: "ravi.k", password: "Secret@123", email: "r@x.com", relativeName: "Sita", relativeRelationship: "Wife", relativePhone: "9876511111" };
    expect(fields(await pub("post", "/patient-auth/register", { ...form, password: "weakpass" }))).toContain("password");
    expect(fields(await pub("post", "/patient-auth/register", { ...form, username: "has space" }))).toContain("username");
    expect(fields(await pub("post", "/patient-auth/register", { ...form, email: undefined }))).toContain("email");
    expect(fields(await pub("post", "/patient-auth/register", { ...form, relativeName: undefined }))).toContain("relativeName");
  });

  it("public checks need valid input", async () => {
    expect((await pub("get", "/patient-auth/username-available?username=a")).status).toBe(422);
    expect((await pub("get", "/patient-auth/username-available?username=has%20space")).status).toBe(422);
    expect((await pub("get", "/patient-auth/patient-exists?firstName=Ravi&phone=abc")).status).toBe(422);
  });

  it("landing-page booking checks every field, including the name", async () => {
    const form = { doctorId: 3, appointmentDateTime: "2026-12-01T10:30", fullName: "Ravi Kumar", phone: "9876543210", dateOfBirth: "1990-05-01", gender: "Male" };
    expect((await pub("post", "/patient-appointments/book-from-landing", form)).status).toBe(201);
    expect(fields(await pub("post", "/patient-appointments/book-from-landing", { ...form, fullName: "R2D2" }))).toContain("fullName");
    expect((await pub("post", "/patient-appointments/book-from-landing", { ...form, appointmentDateTime: "2026-02-30T10:30" })).status).toBe(422);
    expect((await pub("get", "/patient-appointments/landing-doctors?departmentId=0")).status).toBe(422);
    expect((await pub("get", "/patient-appointments/landing-doctors/3/slots")).status).toBe(422);
    expect((await pub("get", "/patient-appointments/landing-doctors/0/slots?date=2026-12-01")).status).toBe(422);
  });

  it("booking, cancel, reschedule and lists are checked", async () => {
    const slot = { doctorId: 3, appointmentDateTime: "2026-12-01T10:30" };
    expect((await call("post", "/patient-appointments", { ...slot, appointmentDateTime: "2026-13-01T10:30" })).status).toBe(422);
    expect((await call("post", "/patient-appointments", { ...slot, appointmentType: "Walk-in" })).status).toBe(422);
    expect((await call("post", "/patient-appointments", { ...slot, reason: "x".repeat(501) })).status).toBe(422);
    expect((await call("post", "/patient-appointments", { appointmentDateTime: slot.appointmentDateTime })).status).toBe(422);
    expect((await call("patch", "/patient-appointments/0/cancel")).status).toBe(422);
    expect((await call("patch", "/patient-appointments/5/reschedule", { newAppointmentDateTime: "tomorrow" })).status).toBe(422);
    expect((await call("get", "/patient-appointments?pageSize=500")).status).toBe(422);
    expect((await call("get", "/patient-appointments/doctors?pageSize=0")).status).toBe(422);
  });

  it("document upload checks name, type, file kind, content and size", async () => {
    const send = (fields, file = ["%PDF-1.4 ok", "r.pdf"]) => {
      let r = request(app).post("/api/v1/patient-documents").set("Authorization", patient);
      Object.entries(fields).forEach(([k, v]) => { r = r.field(k, v); });
      return file ? r.attach("file", Buffer.from(file[0]), file[1]) : r;
    };
    const ok = { documentName: "CBC report - May 2026", documentType: "Report" };
    expect((await send(ok)).status).toBe(201);
    expect((await send({ ...ok, documentName: "<script>x</script>" })).status).toBe(422);
    expect((await send({ ...ok, documentType: "Lab Report" })).status).toBe(422);
    expect((await send({ ...ok, documentSource: "Future" })).status).toBe(422);
    expect((await send(ok, null)).status).toBe(422);
    expect((await send(ok, ["MZ not a pdf", "r.pdf"])).status).toBe(422);
    expect((await send(ok, ["%PDF-1.4 ok", "r.exe"])).status).toBe(422);
    expect((await send(ok, ["", "r.pdf"])).status).toBe(422);
    expect((await call("get", "/patient-documents/0")).status).toBe(422);
  });
});
