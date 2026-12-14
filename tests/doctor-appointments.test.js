const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const doctor = `Bearer ${signToken({ sub: 9, roleName: "Doctor" })}`;
const get = (qs = "", token = doctor) => request(app).get(`/api/v1/doctor-appointments${qs}`).set("Authorization", token);

describe("GET /api/v1/doctor-appointments", () => {
  let query;
  beforeEach(() => { query = jest.spyOn(sequelize, "query").mockResolvedValue([{ AppointmentId: 1 }]); });
  afterEach(() => jest.restoreAllMocks());

  it("uses the token's user id and no filters by default", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(query.mock.calls[0][0]).toContain("sp_Doctor_GetMyAppointments");
    expect(query.mock.calls[0][1].replacements).toEqual({ userId: 9, fromDate: null, toDate: null, status: null, search: null, appointmentId: null, sort: "ASC" });
  });

  it("?date= means that single day", async () => {
    await get("?date=2030-01-15&status=Scheduled");
    expect(query.mock.calls[0][1].replacements).toEqual({ userId: 9, fromDate: "2030-01-15", toDate: "2030-01-15", status: "Scheduled", search: null, appointmentId: null, sort: "ASC" });
  });

  it("?date= accepts DD/MM/YYYY (12/11/2026 = 12 Nov 2026) and rejects impossible dates", async () => {
    await get("?date=12/11/2026");
    expect(query.mock.calls[0][1].replacements).toMatchObject({ fromDate: "2026-11-12", toDate: "2026-11-12" });
    await get("?fromDate=1/11/2026&toDate=30/11/2026");
    expect(query.mock.calls[1][1].replacements).toMatchObject({ fromDate: "2026-11-01", toDate: "2026-11-30" });
    expect((await get("?date=31/02/2026")).status).toBe(422);
    expect((await get("?fromDate=2026-11-20&toDate=2026-11-10")).status).toBe(422);
  });

  it("passes search and sort to the procedure; one appointment by id", async () => {
    await get("?search=ravi&sort=DESC");
    expect(query.mock.calls[0][1].replacements).toMatchObject({ search: "ravi", sort: "DESC" });
    const one = await request(app).get("/api/v1/doctor-appointments/5").set("Authorization", doctor);
    expect(one.status).toBe(200);
    expect(query.mock.calls[1][1].replacements).toMatchObject({ userId: 9, appointmentId: 5, fromDate: null, toDate: null });
    query.mockResolvedValue([]);
    expect((await request(app).get("/api/v1/doctor-appointments/6").set("Authorization", doctor)).status).toBe(404);
    expect((await get("?sort=sideways")).status).toBe(422);
  });

  it("rejects bad dates/status and non-doctors", async () => {
    expect((await get("?date=nope")).status).toBe(422);
    expect((await get("?status=Foo")).status).toBe(422);
    expect((await get("", `Bearer ${signToken({ sub: 1, roleName: "Patient" })}`)).status).toBe(403);
  });
});

describe("GET /api/v1/doctor-appointments/patients", () => {
  afterEach(() => jest.restoreAllMocks());
  it("one row per patient with visit count and last appointment; doctor from the token", async () => {
    const query = jest.spyOn(sequelize, "query").mockResolvedValue([
      { AppointmentId: 1, PatientId: 4, PatientName: "Ravi K", PatientMRN: "M4", PatientPhone: "999", AppointmentDateTime: "2026-11-01T10:00:00", Status: "Completed" },
      { AppointmentId: 2, PatientId: 4, PatientName: "Ravi K", PatientMRN: "M4", PatientPhone: "999", AppointmentDateTime: "2026-12-01T10:00:00", Status: "Scheduled" },
      { AppointmentId: 3, PatientId: 2, PatientName: "Anil B", PatientMRN: "M2", PatientPhone: "888", AppointmentDateTime: "2026-11-05T09:00:00", Status: "Completed" },
    ]);
    const res = await get("/patients");
    expect(res.status).toBe(200);
    expect(query.mock.calls[0][1].replacements).toMatchObject({ userId: 9, fromDate: null, toDate: null, status: null });
    expect(res.body.meta.total).toBe(2);
    expect(res.body.data.map((p) => p.PatientName)).toEqual(["Anil B", "Ravi K"]);
    expect(res.body.data[1]).toMatchObject({ PatientId: 4, TotalAppointments: 2, LastStatus: "Scheduled", LastAppointmentDateTime: "2026-12-01T10:00:00" });
  });
  it("search narrows the patients; Doctor only", async () => {
    jest.spyOn(sequelize, "query").mockResolvedValue([{ PatientId: 4, PatientName: "Ravi K", AppointmentDateTime: "2026-11-01T10:00:00", Status: "Completed" }, { PatientId: 2, PatientName: "Anil B", AppointmentDateTime: "2026-11-05T09:00:00", Status: "Completed" }]);
    expect((await get("/patients?search=ravi")).body.data).toHaveLength(1);
    expect((await get("/patients", `Bearer ${signToken({ sub: 3, roleName: "Patient" })}`)).status).toBe(403);
  });
});
