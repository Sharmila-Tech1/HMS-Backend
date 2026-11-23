const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const as = (roleName, sub = 2) => `Bearer ${signToken({ sub, roleName })}`;
afterEach(() => jest.restoreAllMocks());

describe("/admin/pharmacists (read only)", () => {
  it("Admin lists and views pharmacists with their own id", async () => {
    const q = jest.spyOn(sequelize, "query").mockResolvedValue([{ StatusCode: 200, PharmacistId: 7, FirstName: "Asha" }]);
    const list = await request(app).get("/api/v1/admin/pharmacists?page=1&pageSize=10").set("Authorization", as("Admin"));
    expect(list.status).toBe(200);
    expect(list.body.data[0].PharmacistId).toBe(7);
    expect(q.mock.calls[0][1].replacements.loggedInUserId).toBe(2);
    expect((await request(app).get("/api/v1/admin/pharmacists/7").set("Authorization", as("Admin"))).status).toBe(200);
  });
  it("rows carry ShiftStartTime and ShiftEndTime as HH:mm, list and single", async () => {
    const row = { StatusCode: 200, PharmacistId: 7, ShiftStartTime: new Date("1970-01-01T09:00:00Z"), ShiftEndTime: new Date("1970-01-01T17:30:00Z") };
    jest.spyOn(sequelize, "query").mockResolvedValue([row]);
    const list = await request(app).get("/api/v1/admin/pharmacists").set("Authorization", as("Admin"));
    expect(list.body.data[0]).toMatchObject({ ShiftStartTime: "09:00", ShiftEndTime: "17:30" });
    const one = await request(app).get("/api/v1/admin/pharmacists/7").set("Authorization", as("Admin"));
    expect(one.body.data).toMatchObject({ ShiftStartTime: "09:00", ShiftEndTime: "17:30" });
  });
  it("others are refused, and Admin cannot edit", async () => {
    jest.spyOn(sequelize, "query").mockResolvedValue([]);
    for (const t of ["Doctor", "Patient", "Pharmacist"]) expect((await request(app).get("/api/v1/admin/pharmacists").set("Authorization", as(t))).status).toBe(403);
    expect((await request(app).get("/api/v1/admin/pharmacists")).status).toBe(401);
    expect((await request(app).put("/api/v1/admin/pharmacists/7").set("Authorization", as("Admin")).send({ firstName: "A" })).status).toBe(404);
  });
});

describe("PATCH /admin/appointments/:id/status", () => {
  it("Admin cancels or completes with their own id; SuperAdmin route stays SuperAdmin only", async () => {
    const q = jest.spyOn(sequelize, "query").mockResolvedValue([{ StatusCode: 200, AppointmentId: 5, Status: "Cancelled", Message: "Appointment status updated successfully." }]);
    const res = await request(app).patch("/api/v1/admin/appointments/5/status").set("Authorization", as("Admin")).send({ status: "Cancelled" });
    expect(res.status).toBe(200);
    expect(q.mock.calls[0][1].replacements).toMatchObject({ loggedInUserId: 2, appointmentId: 5, status: "Cancelled" });
    expect((await request(app).patch("/api/v1/admin/appointments/5/status").set("Authorization", as("Admin")).send({ status: "Done" })).status).toBe(422);
    expect((await request(app).patch("/api/v1/admin/appointments/5/status").set("Authorization", as("Doctor")).send({ status: "Completed" })).status).toBe(403);
    expect((await request(app).patch("/api/v1/superadmin/appointments/5/status").set("Authorization", as("Admin")).send({ status: "Completed" })).status).toBe(403);
  });
});
