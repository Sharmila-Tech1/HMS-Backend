const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const patient = `Bearer ${signToken({ sub: 8, roleName: "Patient" })}`;
const admin = `Bearer ${signToken({ sub: 2, roleName: "Admin" })}`;
const API = "/api/v1/patient-appointments";
const future = `${new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10)}T10:00`; // a month ahead (booking is allowed up to 1 year)

// The real column set of usp_Doctor_GetAllDoctors (camelCase, department instead of specialization).
const row = (doctorId, firstName, lastName, departmentName, extra = {}) => ({
  doctorId, id: doctorId, userId: doctorId + 100, username: `u${doctorId}`, doctorCode: `DOC-${doctorId}`, firstName, lastName,
  fullName: `${firstName} ${lastName}`, gender: "Female", email: `${firstName}@x.com`, phone: "999", departmentId: departmentName.startsWith("Neuro") ? 2 : 1,
  departmentName, qualification: "MBBS", yearsOfExperience: 5, consultationFee: 1000, registrationNumber: `R${doctorId}`,
  dateOfJoining: null, endOfWorkingDate: null, employmentStatus: "Active", opdCabin: "C1", availableDays: "Mon,Tue", opdStartTime: "09:00",
  opdEndTime: "14:00", dutyStatus: "On Duty", isActive: true, ...extra,
});
const doctorRows = [row(7, "Radha", "Krishna", "Cardiology"), row(9, "Arjun", "Rao", "Neurology"), row(8, "Sita", "Devi", "Cardiology ")];
// usp_Doctor_GetPublicDoctors: no login, one row per doctor + slot (a doctor with no slots has AvailableDay null).
const publicRows = doctorRows.map((d) => ({
  DoctorId: d.doctorId, FirstName: d.firstName, LastName: d.lastName, DepartmentId: d.departmentId, DepartmentName: d.departmentName,
  ConsultationFee: d.consultationFee, AvailableDay: "Monday", SlotStartTime: "09:00", SlotEndTime: "13:00", SlotDurationMinutes: 15,
  EffectiveFromDate: null, EffectiveToDate: null,
}));
let appts, slots, calls;
beforeEach(() => {
  appts = [{ AppointmentId: 81, DoctorId: 28, Status: "Scheduled" }];
  slots = [{ SlotTime: "10:00", SlotStatus: "Available" }, { SlotTime: "10:15", SlotStatus: "Booked" }];
  calls = [];
  jest.spyOn(sequelize, "query").mockImplementation(async (sql) => {
    calls.push(sql);
    if (sql.includes("usp_Doctor_GetAllDoctors")) return doctorRows;
    if (sql.includes("usp_Doctor_GetPublicDoctors")) return publicRows;
    if (sql.includes("sp_GetPatientAppointments")) return appts;
    if (sql.includes("GetSlots")) return slots;
    if (sql.includes("sp_RescheduleAppointment")) return [{ StatusCode: 200, Message: "Appointment rescheduled successfully." }];
    return [];
  });
});
afterEach(() => jest.restoreAllMocks());

describe("GET /patient-appointments/landing-doctors (public)", () => {
  it("returns only id, name, department and fee, newest first, no token", async () => {
    const res = await request(app).get(`${API}/landing-doctors`);
    expect(res.status).toBe(200);
    expect(res.body.message).toBe("3 doctor(s) found.");
    expect(res.body.data).toEqual([
      { DoctorId: 9, DoctorName: "Arjun Rao", DepartmentId: 2, DepartmentName: "Neurology", ConsultationFee: 1000, YearsOfExperience: null, Qualification: null, ProfileImageUrl: null },
      { DoctorId: 8, DoctorName: "Sita Devi", DepartmentId: 1, DepartmentName: "Cardiology", ConsultationFee: 1000, YearsOfExperience: null, Qualification: null, ProfileImageUrl: null },
      { DoctorId: 7, DoctorName: "Radha Krishna", DepartmentId: 1, DepartmentName: "Cardiology", ConsultationFee: 1000, YearsOfExperience: null, Qualification: null, ProfileImageUrl: null },
    ]);
  });
  it("each doctor shows their own fee", async () => {
    publicRows.forEach((r, i) => { r.ConsultationFee = [500, 800, 1500][i]; });
    const res = await request(app).get(`${API}/landing-doctors`);
    expect(Object.fromEntries(res.body.data.map((d) => [d.DoctorId, d.ConsultationFee]))).toEqual({ 7: 500, 8: 1500, 9: 800 });
    publicRows.forEach((r) => { r.ConsultationFee = 1000; });
  });
  it("filters by departmentId; empty = everyone; non-number = 422", async () => {
    expect((await request(app).get(`${API}/landing-doctors?departmentId=1`)).body.data.map((d) => d.DoctorId)).toEqual([8, 7]);
    expect((await request(app).get(`${API}/landing-doctors?departmentId=`)).body.data).toHaveLength(3);
    expect((await request(app).get(`${API}/landing-doctors?departmentId=abc`)).status).toBe(422);
  });
});

describe("GET /patient-appointments/landing-doctors/:doctorId/slots (public)", () => {
  it("returns only SlotTime and SlotStatus, no token needed", async () => {
    slots = [{ SlotTime: "10:00", SlotStatus: "Available", DoctorEmail: "x@y.z" }, { SlotTime: "10:15", SlotStatus: "Booked" }];
    const res = await request(app).get(`${API}/landing-doctors/9/slots?date=2099-01-05`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([{ SlotTime: "10:00", SlotStatus: "Available" }, { SlotTime: "10:15", SlotStatus: "Booked" }]);
    expect(sequelize.query.mock.calls.at(-1)[1].replacements).toEqual({ doctorId: 9, appointmentDate: "2099-01-05" });
  });
  it("422 for a bad doctor id or missing date; 404 when the doctor does not work that day", async () => {
    expect((await request(app).get(`${API}/landing-doctors/abc/slots?date=2099-01-05`)).status).toBe(422);
    expect((await request(app).get(`${API}/landing-doctors/9/slots`)).status).toBe(422);
    slots = [{ StatusCode: 404, Message: "Doctor is not available on selected date." }];
    expect((await request(app).get(`${API}/landing-doctors/9/slots?date=2099-01-05`)).status).toBe(404);
  });
});

describe("Patient doctor list APIs", () => {
  it("departments: unique, A to Z; 401 without token, 403 for Admin", async () => {
    const ok = await request(app).get(`${API}/doctors/departments`).set("Authorization", patient);
    expect(ok.body).toMatchObject({ success: true, message: "2 department(s) found.", data: [{ DepartmentId: 1, DepartmentName: "Cardiology" }, { DepartmentId: 2, DepartmentName: "Neurology" }] });
    expect((await request(app).get(`${API}/doctors/departments`)).status).toBe(401);
    expect((await request(app).get(`${API}/doctors/departments`).set("Authorization", admin)).status).toBe(403);
  });
  it("doctors: 10 per page with meta, private fields removed, filter + All", async () => {
    const all = await request(app).get(`${API}/doctors?page=1`).set("Authorization", patient);
    expect(all.status).toBe(200);
    expect(all.body.meta).toEqual({ total: 3, page: 1, pageSize: 10, totalPages: 1 });
    expect(all.body.data[0]).toMatchObject({ DoctorId: 9, FirstName: "Arjun", DepartmentName: "Neurology", DepartmentId: 2, ConsultationFee: 1000 });
    expect(all.body.data[0].availability).toEqual([expect.objectContaining({ DayOfWeek: "Monday", StartTime: "09:00", EndTime: "13:00", SlotMinutes: 15 })]);
    expect(sequelize.query.mock.calls.at(-1)[0]).toBe("EXEC dbo.usp_Doctor_GetPublicDoctors"); // no staff user id involved
    for (const d of all.body.data) expect(Object.keys(d)).not.toEqual(expect.arrayContaining(["Email"]));
    expect(JSON.stringify(all.body.data)).not.toMatch(/email|phone|username|userId|registrationNumber/i);
    const one = await request(app).get(`${API}/doctors?departmentId=1&page=1`).set("Authorization", patient);
    expect(one.body.data.map((d) => d.DoctorId)).toEqual([8, 7]);
    expect((await request(app).get(`${API}/doctors?departmentId=`).set("Authorization", patient)).body.meta.total).toBe(3);
  });
  it("doctors: page=0 or pageSize=500 is 422; Admin is 403", async () => {
    expect((await request(app).get(`${API}/doctors?page=0`).set("Authorization", patient)).status).toBe(422);
    expect((await request(app).get(`${API}/doctors?pageSize=500`).set("Authorization", patient)).status).toBe(422);
    expect((await request(app).get(`${API}/doctors`).set("Authorization", admin)).status).toBe(403);
  });
});

describe("PATCH /patient-appointments/:id/reschedule", () => {
  const go = (id = 81, body = { newAppointmentDateTime: future }, token = patient) =>
    request(app).patch(`${API}/${id}/reschedule`).set("Authorization", token).send(body);

  it("moves an own Scheduled appointment to a free slot", async () => {
    const res = await go();
    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Appointment rescheduled successfully.");
    expect(res.body.data).toEqual({ AppointmentId: 81, AppointmentDateTime: `${future.slice(0, 10)}T10:00:00`, Status: "Rescheduled", Message: "Appointment rescheduled successfully." });
    const call = sequelize.query.mock.calls.at(-1);
    expect(call[0]).toContain("sp_RescheduleAppointment");
    expect(call[1].replacements).toMatchObject({ actor: 8, appointmentId: 81, newAppointmentDateTime: `${future.slice(0, 10)}T10:00:00` });
  });
  it("404 for someone else's or unknown appointment", async () => {
    const res = await go(99);
    expect([res.status, res.body.message]).toEqual([404, "Appointment not found."]);
  });
  it("409 for a Cancelled appointment", async () => {
    appts = [{ AppointmentId: 81, DoctorId: 28, Status: "Cancelled" }];
    const res = await go();
    expect([res.status, res.body.message]).toEqual([409, "This appointment is already Cancelled and cannot be rescheduled."]);
  });
  it("409 outside the doctor's slots, 409 booked slot, 400 past time, 422 bad format", async () => {
    expect((await go(81, { newAppointmentDateTime: `${future.slice(0, 10)}T10:10` })).body.message).toMatch(/not available at this time/);
    const booked = await go(81, { newAppointmentDateTime: `${future.slice(0, 10)}T10:15` });
    expect([booked.status, booked.body.message]).toEqual([409, "This slot is already booked. Please pick another time."]);
    const past = await go(81, { newAppointmentDateTime: "2020-01-05T10:00" });
    expect(past.status).toBe(422); // refused by the backend before the procedure (which also rejects past times with 400)
    const bad = await go(81, { newAppointmentDateTime: "23-11-2026 10:00" });
    expect(bad.status).toBe(422);
    expect(calls.some((c) => c.includes("sp_RescheduleAppointment"))).toBe(false);
  });
  it("409 when the doctor doesn't work that day (slots SP 404)", async () => {
    sequelize.query.mockImplementation(async (sql) =>
      sql.includes("sp_GetPatientAppointments") ? appts : sql.includes("GetSlots") ? [{ StatusCode: 404, Message: "Doctor is not available on selected date." }] : []);
    expect((await go()).status).toBe(409);
  });
  it("403 for an Admin token, 401 without a token", async () => {
    expect((await go(81, undefined, admin)).status).toBe(403);
    expect((await request(app).patch(`${API}/81/reschedule`).send({ newAppointmentDateTime: future })).status).toBe(401);
  });
});

describe("staff doctor GETs with the real usp_Doctor_GetAllDoctors columns", () => {
  const get = (url) => request(app).get(`/api/v1${url}`).set("Authorization", admin);
  it("departments, doctors by department and the doctor list all work", async () => {
        expect((await get("/doctors/departments")).body.data).toEqual([{ DepartmentId: 1, DepartmentName: "Cardiology" }, { DepartmentId: 2, DepartmentName: "Neurology" }]);
    const by = await get("/doctors?departmentId=1");
    expect(by.body.data.map((d) => d.doctorId)).toEqual([8, 7]);
    expect(by.body.data[0]).toMatchObject({ departmentName: "Cardiology " });
    const all = await get("/doctor-profiles");
    expect(all.status).toBe(200);
    expect(all.body.data.map((d) => d.doctorId)).toEqual([9, 8, 7]);
  });

  it("doctors with no department yet give an empty department list, not an error", async () => {
    sequelize.query.mockImplementation(async () => [row(7, "Radha", "Krishna", "X", { departmentId: null, departmentName: null })]);
    const res = await get("/doctors/departments");
    expect([res.status, res.body.data]).toEqual([200, []]);
  });
});

describe("DepartmentId is filled from the doctor when the screen omits it", () => {
  const su = `Bearer ${signToken({ sub: 1, roleName: "SuperAdmin" })}`;
  it("SuperAdmin booking sends the doctor's departmentId", async () => {
    sequelize.query.mockImplementation(async (sql) => {
      if (sql.includes("GetSlots")) return [{ SlotTime: "10:30", SlotStatus: "Available" }];
      if (sql.includes("usp_Doctor_GetPublicDoctors")) return publicRows;
      return [{ StatusCode: 201, AppointmentId: 1, Message: "Booked." }];
    });
    const res = await request(app).post("/api/v1/superadmin/appointments").set("Authorization", su)
      .send({ doctorId: 9, patientId: 5, appointmentDateTime: `${future.slice(0, 10)}T10:30` });
    expect(res.status).toBe(201);
    expect(sequelize.query.mock.calls.at(-1)[1].replacements.departmentId).toBe(2); // Arjun Rao, Neurology
  });
});
