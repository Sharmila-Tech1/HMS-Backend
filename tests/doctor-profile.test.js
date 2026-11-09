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

  it("lists doctors with sp_Doctor_GetAllDoctors, which takes no parameters", async () => {
    query.mockResolvedValue([{ DoctorId: "7", UserId: "29" }]);
    const res = await request(app).get("/api/v1/doctor-profiles").set("Authorization", superAdminToken);
    expect(res.body.data).toEqual([{ DoctorId: "7", UserId: "29" }]);
    expect(query.mock.calls[0][0]).toBe("EXEC dbo.sp_Doctor_GetAllDoctors");
  });

  it("gets a profile by id", async () => {
    query.mockResolvedValue([{ DoctorId: "7", Username: "drjohn" }]);
    const res = await request(app).get("/api/v1/doctor-profiles/7").set("Authorization", superAdminToken);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ DoctorId: "7", Username: "drjohn" });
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
    expect(res.body.data).toEqual([{ DoctorId: "7", UserId: "29" }]);
    expect(query.mock.calls[0][0]).toBe("EXEC dbo.sp_Doctor_GetAllDoctors");
  });

  it("keeps individual doctor profiles SuperAdmin-only", async () => {
    const res = await request(app).get("/api/v1/doctor-profiles/7").set("Authorization", adminToken);
    expect(res.status).toBe(403);
    expect(query).not.toHaveBeenCalled();
  });
});

describe("/api/v1/doctors (form dropdowns: speciality -> attending doctor)", () => {
  let query;
  beforeEach(() => { query = jest.spyOn(sequelize, "query"); });
  afterEach(() => jest.restoreAllMocks());

  const doctors = [
    { StatusCode: 200, DoctorId: "3", FirstName: "Ravi", Specialization: "Cardiology" },
    { StatusCode: 200, DoctorId: "9", FirstName: "Sita", Specialization: "neurology " },
    { StatusCode: 200, DoctorId: "5", FirstName: "Asha", Specialization: "Cardiology" },
    { StatusCode: 200, DoctorId: "7", FirstName: "Kiran", Specialization: "Neurology" },
    { StatusCode: 200, DoctorId: "8", FirstName: "Nobody", Specialization: null },
  ];

  it("GET /doctors/specializations: unique (case/space-insensitive), A to Z, from sp_Doctor_GetAllDoctors", async () => {
    query.mockResolvedValue(doctors);
    const res = await request(app).get("/api/v1/doctors/specializations").set("Authorization", adminToken);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(["Cardiology", "neurology"]);
    expect(query.mock.calls[0][0]).toBe("EXEC dbo.sp_Doctor_GetAllDoctors");
  });

  it("GET /doctors?specialization=: only that speciality's doctors, newest first, any case", async () => {
    query.mockResolvedValue(doctors);
    const res = await request(app).get("/api/v1/doctors?specialization=NEUROLOGY").set("Authorization", superAdminToken);
    expect(res.status).toBe(200);
    expect(res.body.data.map((d) => d.DoctorId)).toEqual(["9", "7"]);
    expect(res.body.meta.total).toBe(2);
  });

  it("no filter = all doctors; unknown speciality = empty list; pages like other lists", async () => {
    query.mockResolvedValue(doctors);
    expect((await request(app).get("/api/v1/doctors").set("Authorization", adminToken)).body.meta.total).toBe(5);
    const none = await request(app).get("/api/v1/doctors?specialization=Dermatology").set("Authorization", adminToken);
    expect(none.status).toBe(200);
    expect(none.body.data).toEqual([]);
    const page = await request(app).get("/api/v1/doctors?specialization=Cardiology&page=2&pageSize=1").set("Authorization", adminToken);
    expect(page.body.data.map((d) => d.DoctorId)).toEqual(["3"]);
  });

  it("says so if the procedure returns no Specialization column, instead of an empty dropdown", async () => {
    query.mockResolvedValue([{ StatusCode: 200, DoctorId: "3" }]);
    const res = await request(app).get("/api/v1/doctors/specializations").set("Authorization", adminToken);
    expect(res.status).toBe(500);
    expect(res.body.message).toMatch(/no Specialization column/);
  });

  it("SuperAdmin and Admin only", async () => {
    const doctor = `Bearer ${signToken({ sub: 3, roleName: "Doctor" })}`;
    expect((await request(app).get("/api/v1/doctors/specializations")).status).toBe(401);
    expect((await request(app).get("/api/v1/doctors/specializations").set("Authorization", doctor)).status).toBe(403);
    expect((await request(app).get(`/api/v1/doctors?specialization=${"x".repeat(101)}`).set("Authorization", adminToken)).status).toBe(422);
    expect(query).not.toHaveBeenCalled();
  });
});
