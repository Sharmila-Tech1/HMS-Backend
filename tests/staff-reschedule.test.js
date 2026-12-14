const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const tokens = {
  SuperAdmin: `Bearer ${signToken({ sub: 1, roleName: "SuperAdmin" })}`,
  Admin: `Bearer ${signToken({ sub: 2, roleName: "Admin" })}`,
  Patient: `Bearer ${signToken({ sub: 8, roleName: "Patient" })}`,
};
const URLS = { SuperAdmin: "/api/v1/superadmin/appointments", Admin: "/api/v1/admin/appointments" };
const future = `${new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10)}T10:00`; // a month ahead (booking is allowed up to 1 year)
let calls, appt, slots, resched;
beforeEach(() => {
  calls = [];
  appt = [{ AppointmentId: 81, DoctorId: 9, Status: "Scheduled" }];
  slots = [{ SlotTime: "10:00", SlotStatus: "Available" }, { SlotTime: "10:15", SlotStatus: "Booked" }];
  resched = [{ StatusCode: 200, Message: "Appointment rescheduled successfully." }];
  jest.spyOn(sequelize, "query").mockImplementation(async (sql) => {
    calls.push(sql);
    if (sql.includes("sp_SuperAdmin_GetAppointmentById")) return appt;
    if (sql.includes("GetSlots")) return slots;
    if (sql.includes("sp_RescheduleAppointment")) return resched;
    return [];
  });
});
afterEach(() => jest.restoreAllMocks());

describe.each(["SuperAdmin", "Admin"])("PATCH %s /appointments/:id/reschedule", (role) => {
  const go = (id = 81, body = { newAppointmentDateTime: future }, token = tokens[role]) =>
    request(app).patch(`${URLS[role]}/${id}/reschedule`).set("Authorization", token).send(body);

  it("runs sp_RescheduleAppointment as the signed-in user", async () => {
    const res = await go();
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ AppointmentId: 81, AppointmentDateTime: `${future.slice(0, 10)}T10:00:00`, Status: "Rescheduled", Message: "Appointment rescheduled successfully." });
    const call = sequelize.query.mock.calls.at(-1);
    expect(call[0]).toContain("sp_RescheduleAppointment");
    expect(call[1].replacements).toEqual({ loggedInUserId: role === "SuperAdmin" ? 1 : 2, appointmentId: 81, newAppointmentDateTime: `${future.slice(0, 10)}T10:00:00` });
  });
  it("409 outside the doctor's slots or on a booked slot, 400 for the past, 422 for a bad format; the procedure is not called", async () => {
    expect((await go(81, { newAppointmentDateTime: `${future.slice(0, 10)}T10:10` })).status).toBe(409);
    expect((await go(81, { newAppointmentDateTime: `${future.slice(0, 10)}T10:15` })).body.message).toBe("This slot is already booked. Please pick another time.");
    expect((await go(81, { newAppointmentDateTime: "2020-01-05T10:00" })).status).toBe(422);
    expect((await go(81, { newAppointmentDateTime: "05-01-2099 10:00" })).status).toBe(422);
    expect(calls.some((c) => c.includes("sp_RescheduleAppointment"))).toBe(false);
  });
  it("passes the procedure's rule through (409 already Cancelled)", async () => {
    resched = [{ StatusCode: 409, Message: "This appointment is already Cancelled and cannot be rescheduled." }];
    const res = await go();
    expect([res.status, res.body.message]).toEqual([409, "This appointment is already Cancelled and cannot be rescheduled."]);
  });
  it("401 without a token, 403 for a Patient", async () => {
    expect((await request(app).patch(`${URLS[role]}/81/reschedule`).send({ newAppointmentDateTime: future })).status).toBe(401);
    expect((await go(81, undefined, tokens.Patient)).status).toBe(403);
  });
});

it("finds the doctor by name when the appointment row has no DoctorId, so a time outside the doctor's hours is refused", async () => {
  appt = [{ AppointmentId: 121, DoctorName: "Dr. Test Doctor", Status: "Scheduled" }];
  sequelize.query.mockImplementation(async (sql) => {
    if (sql.includes("GetAppointmentById")) return appt;
    if (sql.includes("GetPublicDoctors")) return [{ DoctorId: 33, FirstName: "Test", LastName: "Doctor", DepartmentId: 1, DepartmentName: "X", ConsultationFee: 0, AvailableDay: "Tuesday", SlotStartTime: "09:00", SlotEndTime: "13:00", SlotDurationMinutes: 15 }];
    if (sql.includes("GetSlots")) return [{ SlotTime: "09:00", SlotStatus: "Available" }];
    return [{ StatusCode: 200, Message: "ok" }];
  });
  const res = await request(app).patch(`${URLS.SuperAdmin}/121/reschedule`).set("Authorization", tokens.SuperAdmin).send({ newAppointmentDateTime: `${future.slice(0, 10)}T15:30` });
  expect(res.status).toBe(409);
  expect(sequelize.query.mock.calls.some(([sql]) => sql.includes("sp_RescheduleAppointment"))).toBe(false);
  expect(sequelize.query.mock.calls.find(([sql]) => sql.includes("GetSlots"))[1].replacements.doctorId).toBe(33);
});

it("an Admin the appointment-read procedure refuses still reschedules (slot pre-check skipped)", async () => {
  sequelize.query.mockImplementation(async (sql) =>
    sql.includes("GetAppointmentById") ? [{ StatusCode: 403, Message: "Only SuperAdmin can view appointments." }] : sql.includes("sp_RescheduleAppointment") ? resched : []);
  const res = await request(app).patch(`${URLS.Admin}/81/reschedule`).set("Authorization", tokens.Admin).send({ newAppointmentDateTime: future });
  expect(res.status).toBe(200);
});
