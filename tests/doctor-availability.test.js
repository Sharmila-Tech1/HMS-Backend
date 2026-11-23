const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const token = (roleName, sub = 1) => `Bearer ${signToken({ sub, roleName })}`;
const raiserror = (message) => Object.assign(new Error(message), { original: { number: 50000, message } });
const slot = { dayOfWeek: "Monday", startTime: "09:00", endTime: "13:00", consultationFee: 500 }; // update: one day
const setup = { doctorId: 1, days: ["Monday", "Tuesday"], startTime: "09:00", endTime: "13:00", consultationFee: 500 }; // create: several days
const t = (hhmm) => new Date(`1970-01-01T${hhmm}:00.000Z`); // how tedious returns SQL TIME

describe("/api/v1/doctor-availability", () => {
  let query;
  beforeEach(() => { query = jest.spyOn(sequelize, "query"); });
  afterEach(() => jest.restoreAllMocks());

  it("lets any signed-in user view a schedule (the procedure orders it) with HH:mm times", async () => {
    query.mockResolvedValue([
      { AvailabilityId: 3, DayOfWeek: "Monday", StartTime: t("09:00"), EndTime: t("13:00") },
      { AvailabilityId: 1, DayOfWeek: "Monday", StartTime: t("14:00"), EndTime: t("18:00") },
      { AvailabilityId: 2, DayOfWeek: "Tuesday", StartTime: t("09:00"), EndTime: t("12:00") },
    ]);
    const res = await request(app).get("/api/v1/doctor-availability/1").set("Authorization", token("Patient", 8));
    expect(res.status).toBe(200);
    expect(res.body.data.map((r) => [r.AvailabilityId, r.StartTime, r.EndTime])).toEqual([[3, "09:00", "13:00"], [1, "14:00", "18:00"], [2, "09:00", "12:00"]]);
    expect(query.mock.calls[0][0]).toBe("EXEC dbo.usp_DoctorAvailability_GetByDoctor @DoctorId = :doctorId");
    expect(query.mock.calls[0][1].replacements).toEqual({ doctorId: 1 });
  });

  it("lists a doctor's slots for a date (DD/MM/YYYY or ISO) for any signed-in user", async () => {
    query.mockResolvedValue([{ SlotTime: "09:00", SlotStatus: "Available" }, { SlotTime: "09:15", SlotStatus: "Booked" }]);
    const res = await request(app).get("/api/v1/doctor-availability/1/slots?date=16/11/2026").set("Authorization", token("Patient", 8));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([{ SlotTime: "09:00", SlotStatus: "Available" }, { SlotTime: "09:15", SlotStatus: "Booked" }]);
    expect(query.mock.calls[0][0]).toContain("usp_DoctorAvailability_GetSlots");
    expect(query.mock.calls[0][1].replacements).toEqual({ doctorId: 1, appointmentDate: "2026-11-16" });
    await request(app).get("/api/v1/doctor-availability/1/slots?date=2026-11-16").set("Authorization", token("Patient", 8));
    expect(query.mock.calls[1][1].replacements.appointmentDate).toBe("2026-11-16");
  });

  it("slots: 422 without/with a bad date, 404 when the doctor doesn't work that day, 401 without a token", async () => {
    const auth = token("Patient", 8);
    expect((await request(app).get("/api/v1/doctor-availability/1/slots").set("Authorization", auth)).status).toBe(422);
    expect((await request(app).get("/api/v1/doctor-availability/1/slots?date=31/02/2026").set("Authorization", auth)).status).toBe(422);
    expect((await request(app).get("/api/v1/doctor-availability/1/slots?date=2026-11-16")).status).toBe(401);
    query.mockResolvedValue([{ StatusCode: 404, Message: "Doctor is not available on selected date." }]);
    const res = await request(app).get("/api/v1/doctor-availability/1/slots?date=2026-11-15").set("Authorization", auth);
    expect(res.status).toBe(404);
    expect(res.body.message).toBe("Doctor is not available on selected date.");
  });

  it("creates a slot as SuperAdmin/Admin with the token's user id", async () => {
    query.mockResolvedValue([{ AvailabilityId: "5", Message: "Doctor Availability Created Successfully" }]);
    const res = await request(app).post("/api/v1/doctor-availability").set("Authorization", token("Admin", 2)).send(setup);
    expect(res.status).toBe(201);
    expect(res.body.message).toBe("Doctor Availability Created Successfully");
    expect(query.mock.calls[0][0]).toContain("EXEC dbo.usp_DoctorAvailability_Create");
    expect(query.mock.calls[0][1].replacements).toEqual({ loggedInUserId: 2, doctorId: 1, availableDays: "Monday,Tuesday", startTime: "09:00", endTime: "13:00", consultationFee: 500 });
    expect(query.mock.calls[0][0]).not.toMatch(/SlotMinutes|DayOfWeek/);
  });

  it("create without days sends NULL (the procedure then uses Monday to Saturday); fee defaults to 0", async () => {
    query.mockResolvedValue([{ Message: "Doctor availability created successfully." }]);
    const { days, consultationFee, ...minimal } = setup;
    expect((await request(app).post("/api/v1/doctor-availability").set("Authorization", token("Admin")).send(minimal)).status).toBe(201);
    expect(query.mock.calls[0][1].replacements).toMatchObject({ availableDays: null, consultationFee: 0 });
  });

  it("create with dayOfWeek sends only that day (slotMinutes is ignored)", async () => {
    query.mockResolvedValue([{ Message: "OK" }]);
    const { days, ...rest } = setup;
    const res = await request(app).post("/api/v1/doctor-availability").set("Authorization", token("Admin")).send({ ...rest, dayOfWeek: "Sunday", slotMinutes: 15 });
    expect(res.status).toBe(201);
    expect(query.mock.calls[0][1].replacements.availableDays).toBe("Sunday");
    expect((await request(app).post("/api/v1/doctor-availability").set("Authorization", token("Admin")).send({ ...setup, dayOfWeek: "Sunday" })).status).toBe(422);
  });

  it("updates and deletes by availability id", async () => {
    query.mockResolvedValue([{ Message: "OK" }]);
    expect((await request(app).put("/api/v1/doctor-availability/5").set("Authorization", token("SuperAdmin")).send(slot)).status).toBe(200);
    expect(query.mock.calls[0][1].replacements).toEqual({ ...slot, loggedInUserId: 1, availabilityId: 5 });
    expect((await request(app).delete("/api/v1/doctor-availability/5").set("Authorization", token("SuperAdmin"))).status).toBe(200);
    expect(query.mock.calls[1][1].replacements).toEqual({ loggedInUserId: 1, availabilityId: 5 });
  });

  it.each([
    ["Doctor not found.", 404],
    ["Doctor availability already exists.", 409],
    ["End time must be greater than start time.", 400],
  ])("maps the procedure's RAISERROR '%s' to %i", async (message, status) => {
    query.mockRejectedValue(raiserror(message));
    const res = await request(app).post("/api/v1/doctor-availability").set("Authorization", token("Admin")).send(setup);
    expect(res.status).toBe(status);
    expect(res.body.message).toBe(message);
  });

  it("blocks patients and doctors from changing schedules, and bad input, before the database", async () => {
    expect((await request(app).post("/api/v1/doctor-availability").set("Authorization", token("Patient")).send(setup)).status).toBe(403);
    expect((await request(app).delete("/api/v1/doctor-availability/5").set("Authorization", token("Doctor"))).status).toBe(403);
    const bad = await request(app).post("/api/v1/doctor-availability").set("Authorization", token("Admin"))
      .send({ doctorId: 1, days: ["Funday"], startTime: "9am", endTime: "13:00", consultationFee: -1 });
    expect(bad.status).toBe(422);
    expect(bad.body.errors.map((e) => e.field).sort()).toEqual(["consultationFee", "days.0", "startTime"]);
    expect((await request(app).get("/api/v1/doctor-availability/1")).status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });
});
