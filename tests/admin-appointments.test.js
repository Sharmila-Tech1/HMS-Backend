const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const admin = `Bearer ${signToken({ sub: 2, roleName: "Admin" })}`;
const patient = `Bearer ${signToken({ sub: 8, roleName: "Patient" })}`;
const body = { doctorId: 1, patientId: 5, appointmentDateTime: "2027-03-16T10:30", reason: "Fever" };
let rows;
beforeEach(() => {
  rows = { patient: [{ PatientId: 5, UserId: 40 }] };
  jest.spyOn(sequelize, "query").mockImplementation(async (sql) => {
    if (sql.includes("GetSlots")) return [{ SlotTime: "10:30", SlotStatus: "Available" }];
    if (sql.includes("sp_BookAppointment")) return [{ StatusCode: 201, AppointmentId: 9, Message: "Booked." }];
    return rows.patient;
  });
});
afterEach(() => jest.restoreAllMocks());

describe("POST /api/v1/admin/appointments", () => {
  it("books through the portal SP for the patient's login id", async () => {
    const res = await request(app).post("/api/v1/admin/appointments").set("Authorization", admin).send(body);
    expect(res.status).toBe(201);
    const call = sequelize.query.mock.calls.at(-1);
    expect(call[0]).toContain("sp_BookAppointment");
    expect(call[1].replacements).toMatchObject({ userId: 40, doctorId: 1, appointmentDateTime: "2027-03-16T10:30:00" });
  });

  it("refuses guest patients (no login) and non-Admin tokens", async () => {
    rows.patient = [{ PatientId: 5, UserId: null }];
    expect((await request(app).post("/api/v1/admin/appointments").set("Authorization", admin).send(body)).status).toBe(400);
    expect((await request(app).post("/api/v1/admin/appointments").set("Authorization", patient).send(body)).status).toBe(403);
  });

  it("lets Admin list and read appointments through the same handlers", async () => {
    sequelize.query.mockImplementation(async () => [{ AppointmentId: 9 }]);
    const list = await request(app).get("/api/v1/admin/appointments?fromDate=01/12/2026").set("Authorization", admin);
    const one = await request(app).get("/api/v1/admin/appointments/9").set("Authorization", admin);
    expect([list.status, one.status]).toEqual([200, 200]);
    expect(sequelize.query.mock.calls[0][1].replacements).toMatchObject({ loggedInUserId: 2, fromDate: "2026-12-01" });
    expect((await request(app).get("/api/v1/admin/appointments").set("Authorization", patient)).status).toBe(403);
  });
});
