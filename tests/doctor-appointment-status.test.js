const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const doctor = `Bearer ${signToken({ sub: 9, roleName: "Doctor" })}`;
const patch = (id, body, token = doctor) => request(app).patch(`/api/v1/doctor-appointments/${id}/status`).set("Authorization", token).send(body);

describe("PATCH /api/v1/doctor-appointments/:id/status", () => {
  let query;
  beforeEach(() => { query = jest.spyOn(sequelize, "query").mockResolvedValue([{ StatusCode: 200, AppointmentId: 165, Status: "In Consultation", UpdatedAt: "2026-11-30T11:00:00", Message: "Appointment status updated successfully." }]); });
  afterEach(() => jest.restoreAllMocks());

  it.each(["In Consultation", "Completed", "Cancelled"])("%s calls the procedure with the token's doctor", async (status) => {
    const res = await patch(165, { status });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ AppointmentId: 165, Status: "In Consultation" });
    expect(res.body.message).toBe("Appointment status updated successfully.");
    expect(query.mock.calls[0][0]).toContain("sp_Doctor_UpdateAppointmentStatus");
    expect(query.mock.calls[0][1].replacements).toEqual({ userId: 9, id: 165, status });
  });

  it.each([[403, "Appointment belongs to another doctor."], [404, "Appointment not found."], [409, "Invalid status transition."], [400, "Invalid status."]])("passes the procedure's %s through", async (code, message) => {
    query.mockResolvedValue([{ StatusCode: code, Message: message }]);
    const res = await patch(165, { status: "Completed" });
    expect(res.status).toBe(code);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toBe(message);
  });

  it("refuses bad input without calling the database", async () => {
    for (const body of [{}, { status: "Scheduled" }, { status: "NoShow" }, { status: "completed " + "x" }, { status: "" }, { status: 5 }]) {
      expect((await patch(165, body)).status).toBe(422);
    }
    expect((await patch(0, { status: "Completed" })).status).toBe(422);
    expect((await patch("abc", { status: "Completed" })).status).toBe(422);
    expect(query).not.toHaveBeenCalled();
  });

  it("is for doctors only", async () => {
    expect((await patch(165, { status: "Completed" }, `Bearer ${signToken({ sub: 2, roleName: "Patient" })}`)).status).toBe(403);
    expect((await request(app).patch("/api/v1/doctor-appointments/165/status").send({ status: "Completed" })).status).toBe(401);
  });
});
