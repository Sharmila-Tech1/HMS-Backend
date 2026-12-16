const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const superAdminToken = `Bearer ${signToken({ sub: 8, roleName: "SuperAdmin" })}`;
const adminToken = `Bearer ${signToken({ sub: 1, roleName: "Admin" })}`;
const raiserror = (message) => Object.assign(new Error(message), { original: { number: 50000, message } });

describe("/api/v1/doctor-profiles", () => {
  let query;
  beforeEach(() => { query = jest.spyOn(sequelize, "query"); });
  afterEach(() => jest.restoreAllMocks());

  it("lists doctors with usp_Doctor_GetAllDoctors, passing the signed-in user id", async () => {
    query.mockResolvedValue([{ DoctorId: "7", UserId: "29" }]);
    const res = await request(app).get("/api/v1/doctor-profiles").set("Authorization", superAdminToken);
    expect(res.body.data).toEqual([{ DoctorId: "7", UserId: "29", ProfileImageUrl: null }]);
    expect(query.mock.calls[0][0]).toBe("EXEC dbo.usp_Doctor_GetAllDoctors @LoggedInUserId = :loggedInUserId");
    expect(query.mock.calls[0][1].replacements).toEqual({ loggedInUserId: 8 });
  });

  it("returns each doctor once with their slots nested, Monday-first, and pages doctors not slots", async () => {
    const t = (hhmm) => new Date(`1970-01-01T${hhmm}:00.000Z`);
    const slot = (AvailabilityId, DayOfWeek, StartTime) => ({ AvailabilityId, DayOfWeek, StartTime: t(StartTime), EndTime: t("18:00"), SlotMinutes: 30, AvailabilityConsultationFee: 500, AvailabilityActive: true });
    query.mockResolvedValue([
      { DoctorId: "7", FirstName: "Asha", ...slot(11, "Tuesday", "09:00") },
      { DoctorId: "7", FirstName: "Asha", ...slot(10, "Monday", "09:00") },
      { DoctorId: "9", FirstName: "Ravi", AvailabilityId: null, DayOfWeek: null, StartTime: null, EndTime: null, SlotMinutes: null, AvailabilityConsultationFee: null, AvailabilityActive: null },
    ]);
    const res = await request(app).get("/api/v1/doctor-profiles?pageSize=1").set("Authorization", superAdminToken);
    expect(res.body.meta.total).toBe(2);
    expect(res.body.data).toEqual([{ DoctorId: "9", FirstName: "Ravi", ProfileImageUrl: null, availability: [] }]);
    const page2 = await request(app).get("/api/v1/doctor-profiles?page=2&pageSize=1").set("Authorization", superAdminToken);
    expect(page2.body.data[0]).toEqual({
      DoctorId: "7", FirstName: "Asha", ProfileImageUrl: null,
      availability: [
        { AvailabilityId: 10, DayOfWeek: "Monday", StartTime: "09:00", EndTime: "18:00", SlotMinutes: 30, ConsultationFee: 500 },
        { AvailabilityId: 11, DayOfWeek: "Tuesday", StartTime: "09:00", EndTime: "18:00", SlotMinutes: 30, ConsultationFee: 500 },
      ],
    });
  });

  it("finds a doctor by username through the users table when the list has no Username column", async () => {
    query.mockImplementation(async (sql) => {
      if (sql.includes("FROM dbo.users")) return [{ id: 29 }];
      if (sql.includes("usp_Doctor_GetAllDoctors")) return [{ DoctorId: "6", UserId: "28" }, { DoctorId: "7", UserId: "29" }];
      return [{ DoctorId: "7" }];
    });
    const res = await request(app).get("/api/v1/doctor-profiles/drjohn").set("Authorization", superAdminToken);
    expect(res.status).toBe(200);
    expect(query.mock.calls.at(-1)[1].replacements).toEqual({ loggedInUserId: 8, doctorId: "7" });
  });

  it("gets a profile by id", async () => {
    query.mockResolvedValue([{ DoctorId: "7", Username: "drjohn" }]);
    const res = await request(app).get("/api/v1/doctor-profiles/7").set("Authorization", superAdminToken);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ DoctorId: "7", Username: "drjohn", ProfileImageUrl: null });
    expect(query.mock.calls[0][1].replacements).toEqual({ loggedInUserId: 8, doctorId: 7 });
  });

  it("gets a profile by username by resolving its DoctorId from the doctor list", async () => {
    query
      .mockResolvedValueOnce([{ DoctorId: "6", Username: "other" }, { DoctorId: "7", Username: "DrJohn" }])
      .mockResolvedValueOnce([{ DoctorId: "7", Username: "DrJohn" }]);
    const res = await request(app).get("/api/v1/doctor-profiles/drjohn").set("Authorization", superAdminToken);
    expect(res.status).toBe(200);
    expect(query.mock.calls[1][1].replacements).toEqual({ loggedInUserId: 8, doctorId: "7" });
  });

  it("returns 404 for an unknown username", async () => {
    query.mockResolvedValue([{ DoctorId: "6", Username: "other" }]);
    const res = await request(app).delete("/api/v1/doctor-profiles/nobody").set("Authorization", superAdminToken);
    expect(res.status).toBe(404);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("maps the SP's 'Only SuperAdmin...' error to 403", async () => {
    query.mockRejectedValue(raiserror("Only SuperAdmin can view doctors."));
    const res = await request(app).get("/api/v1/doctor-profiles").set("Authorization", superAdminToken);
    expect(res.status).toBe(403);
    expect(res.body.message).toBe("Only SuperAdmin can view doctors.");
  });

  it("allows Admins to list doctors", async () => {
    query.mockResolvedValue([{ DoctorId: "7", UserId: "29" }]);
    const res = await request(app).get("/api/v1/doctor-profiles").set("Authorization", adminToken);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([{ DoctorId: "7", UserId: "29", ProfileImageUrl: null }]);
    expect(query.mock.calls[0][0]).toBe("EXEC dbo.usp_Doctor_GetAllDoctors @LoggedInUserId = :loggedInUserId");
  });

  it("keeps individual doctor profiles SuperAdmin-only", async () => {
    const res = await request(app).get("/api/v1/doctor-profiles/7").set("Authorization", adminToken);
    expect(res.status).toBe(403);
    expect(query).not.toHaveBeenCalled();
  });
});

describe("/api/v1/doctors (form dropdowns: department -> attending doctor)", () => {
  let query;
  beforeEach(() => { query = jest.spyOn(sequelize, "query"); });
  afterEach(() => jest.restoreAllMocks());

  const doctors = [
    { StatusCode: 200, doctorId: 3, firstName: "Ravi", departmentId: 1, departmentName: "Cardiology" },
    { StatusCode: 200, doctorId: 9, firstName: "Sita", departmentId: 2, departmentName: "Neurology" },
    { StatusCode: 200, doctorId: 5, firstName: "Asha", departmentId: 1, departmentName: "Cardiology" },
    { StatusCode: 200, doctorId: 7, firstName: "Kiran", departmentId: 2, departmentName: "Neurology" },
    { StatusCode: 200, doctorId: 8, firstName: "Nobody", departmentId: null, departmentName: null },
  ];

  it("GET /doctors/departments: unique { DepartmentId, DepartmentName }, A to Z, from usp_Doctor_GetAllDoctors", async () => {
    query.mockResolvedValue(doctors);
    const res = await request(app).get("/api/v1/doctors/departments").set("Authorization", adminToken);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([{ DepartmentId: 1, DepartmentName: "Cardiology" }, { DepartmentId: 2, DepartmentName: "Neurology" }]);
    expect(query.mock.calls[0][0]).toBe("EXEC dbo.usp_Doctor_GetAllDoctors @LoggedInUserId = :loggedInUserId");
  });

  it("GET /doctors?departmentId=: only that department's doctors, newest first", async () => {
    query.mockResolvedValue(doctors);
    const res = await request(app).get("/api/v1/doctors?departmentId=2").set("Authorization", superAdminToken);
    expect(res.status).toBe(200);
    expect(res.body.data.map((d) => d.doctorId)).toEqual([9, 7]);
    expect(res.body.meta.total).toBe(2);
  });

  it("no filter = all doctors; unknown department = empty list; pages like other lists", async () => {
    query.mockResolvedValue(doctors);
    expect((await request(app).get("/api/v1/doctors").set("Authorization", adminToken)).body.meta.total).toBe(5);
    const none = await request(app).get("/api/v1/doctors?departmentId=99").set("Authorization", adminToken);
    expect(none.status).toBe(200);
    expect(none.body.data).toEqual([]);
    const page = await request(app).get("/api/v1/doctors?departmentId=1&page=2&pageSize=1").set("Authorization", adminToken);
    expect(page.body.data.map((d) => d.doctorId)).toEqual([3]);
  });

  it("says so if the procedure returns no departmentId column, instead of an empty dropdown", async () => {
    query.mockResolvedValue([{ StatusCode: 200, doctorId: 3 }]);
    const res = await request(app).get("/api/v1/doctors/departments").set("Authorization", adminToken);
    expect(res.status).toBe(500);
    expect(res.body.message).toMatch(/no departmentId column/);
  });

  it("SuperAdmin, Admin and Patient only; departmentId must be a number", async () => {
    const doctor = `Bearer ${signToken({ sub: 3, roleName: "Doctor" })}`;
    expect((await request(app).get("/api/v1/doctors/departments")).status).toBe(401);
    expect((await request(app).get("/api/v1/doctors/departments").set("Authorization", doctor)).status).toBe(403);
    expect((await request(app).get("/api/v1/doctors?departmentId=abc").set("Authorization", adminToken)).status).toBe(422);
    expect(query).not.toHaveBeenCalled();
  });
  const form = { firstName: "Asha", gender: "Female", departmentId: 3, yearsOfExperience: 5, qualificationDegree: "MBBS", phone: "9000011111", email: "a@x.com", consultationFee: 800, availableDays: ["Mon", "Tue"], dutyStatus: "On Duty" };

  it("creates a profile for an existing doctor user with usp_Doctor_CreateProfile", async () => {
    query.mockResolvedValue([{ statusCode: 201, doctorId: "30", message: "Doctor profile created successfully." }]);
    const res = await request(app).post("/api/v1/doctor-profiles").set("Authorization", superAdminToken).send({ ...form, userId: 155 });
    expect(res.status).toBe(201);
    expect(res.body.message).toBe("Doctor profile created successfully.");
    expect(query.mock.calls[0][0]).toContain("EXEC dbo.usp_Doctor_CreateProfile");
    expect(query.mock.calls[0][1].replacements).toMatchObject({ loggedInUserId: 8, userId: 155, availableDays: "Mon,Tue", qualification: "MBBS" });
  });

  it("rejects a dutyStatus the Doctors table does not allow, and a create with no userId/username", async () => {
    const bad = await request(app).post("/api/v1/doctor-profiles").set("Authorization", superAdminToken).send({ ...form, userId: 1, dutyStatus: "Busy" });
    const none = await request(app).post("/api/v1/doctor-profiles").set("Authorization", superAdminToken).send(form);
    expect([bad.status, none.status]).toEqual([422, 422]);
    expect(query).not.toHaveBeenCalled();
  });

  it("maps 'Access denied.' to 403", async () => {
    query.mockRejectedValue(raiserror("Access denied."));
    const res = await request(app).get("/api/v1/doctor-profiles").set("Authorization", adminToken);
    expect(res.status).toBe(403);
  });

  it("returns 404 when the procedure says 'Doctor not found.' on update or delete", async () => {
    query.mockRejectedValue(raiserror("Doctor not found."));
    const put = await request(app).put("/api/v1/doctor-profiles/99").set("Authorization", superAdminToken).send({ ...form, doctorCode: "DOC1" });
    const del = await request(app).delete("/api/v1/doctor-profiles/99").set("Authorization", superAdminToken);
    expect([put.status, del.status]).toEqual([404, 404]);
  });
});

describe("department_name rename: works whatever the procedure calls it", () => {
  const { sequelize: db } = require("../src/config/database");
  afterEach(() => jest.restoreAllMocks());

  it("GET /doctors/departments lists unique { DepartmentId, DepartmentName } A to Z", async () => {
    jest.spyOn(db, "query").mockResolvedValue([
      { StatusCode: 200, DoctorId: "3", DepartmentId: 2, DepartmentName: "Neurology" },
      { StatusCode: 200, DoctorId: "5", DepartmentId: 1, DepartmentName: "Cardiology" },
      { StatusCode: 200, DoctorId: "6", DepartmentId: 1, DepartmentName: "Cardiology" },
    ]);
    const res = await request(app).get("/api/v1/doctors/departments").set("Authorization", adminToken);
    expect(res.body.data).toEqual([{ DepartmentId: 1, DepartmentName: "Cardiology" }, { DepartmentId: 2, DepartmentName: "Neurology" }]);
  });
});
