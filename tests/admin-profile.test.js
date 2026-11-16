const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const adminToken = `Bearer ${signToken({ sub: 1, roleName: "Admin" })}`;
const superAdminToken = `Bearer ${signToken({ sub: 8, roleName: "SuperAdmin" })}`;
const doctorToken = `Bearer ${signToken({ sub: 3, roleName: "Doctor" })}`;

describe("/api/v1/admin-profile", () => {
  let query;
  beforeEach(() => { query = jest.spyOn(sequelize, "query"); });
  afterEach(() => jest.restoreAllMocks());

  it("creates the signed-in Admin's profile, user id from the token", async () => {
    query.mockResolvedValue([{ StatusCode: 201, ProfileId: "4", UserId: "1", Message: "Admin profile created successfully." }]);
    const res = await request(app).post("/api/v1/admin-profile").set("Authorization", adminToken)
      .send({ firstName: "Asha", phone: "9876543210", userId: 99 });

    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({ ProfileId: "4", UserId: "1", Message: "Admin profile created successfully." });
    expect(query.mock.calls[0][1].replacements).toMatchObject({ userId: 1, designation: null, department: null });
  });

  it("GET /admin-profile returns the signed-in Admin's own profile (user id from the token)", async () => {
    query.mockResolvedValue([{ StatusCode: 200, UserId: "1", FirstName: "Asha", Department: "OPD" }]);
    const res = await request(app).get("/api/v1/admin-profile").set("Authorization", adminToken);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ UserId: "1", FirstName: "Asha", Department: "OPD" });
    expect(query.mock.calls[0][0]).toMatch(/^EXEC dbo\.sp_GetAdminProfile @UserId = :userId$/);
    expect(query.mock.calls[0][1].replacements).toEqual({ userId: 1 });
  });

  it("GET /admin-profile is 404 when the procedure returns nothing, and Admin-only", async () => {
    query.mockResolvedValue([]);
    expect((await request(app).get("/api/v1/admin-profile").set("Authorization", adminToken)).status).toBe(404);
    expect((await request(app).get("/api/v1/admin-profile").set("Authorization", superAdminToken)).status).toBe(403);
  });

  it("PUT /admin-profile sends every sp_UpdateAdminProfile parameter, user id from the token", async () => {
    query.mockResolvedValue([{ StatusCode: 200, Message: "Admin profile updated successfully." }]);
    const res = await request(app).put("/api/v1/admin-profile").set("Authorization", adminToken)
      .send({ firstName: "Asha", lastName: "Rao", phone: "9876543210", email: "Asha@X.com", designation: "Manager", department: "OPD", userId: 99 });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Admin profile updated successfully.");
    const [sql, { replacements }] = query.mock.calls[0];
    expect([...sql.matchAll(/@(\w+)\s*=/g)].map((m) => m[1]).sort())
      .toEqual(["Department", "Designation", "Email", "FirstName", "LastName", "Phone", "UserId"]);
    expect(replacements).toEqual({ userId: 1, firstName: "Asha", lastName: "Rao", phone: "9876543210", email: "asha@x.com", designation: "Manager", department: "OPD" });
    expect((await request(app).put("/api/v1/admin-profile").set("Authorization", adminToken).send({ lastName: "Rao" })).status).toBe(422);
  });

  it("returns the SP's 409 when the profile already exists", async () => {
    query.mockResolvedValue([{ StatusCode: 409, Message: "Admin profile already exists." }]);
    const res = await request(app).post("/api/v1/admin-profile").set("Authorization", adminToken)
      .send({ firstName: "Asha", phone: "9876543210" });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe("Admin profile already exists.");
  });

  it("lists complete patient profiles for Admin and SuperAdmin", async () => {
    query.mockResolvedValueOnce([{ StatusCode: 200, PatientId: "2", UserId: "8", Username: "eleanor" }])
      .mockResolvedValueOnce([{ StatusCode: 200, PatientId: "2", UserId: "8", Username: "eleanor", Allergies: "Dust" }]);
    const res = await request(app).get("/api/v1/admin-profile/patients").set("Authorization", adminToken);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({ PatientId: "2", UserId: "8", Username: "eleanor", Allergies: "Dust" });
    expect(query.mock.calls[0][1].replacements).toEqual({ adminUserId: 1, id: null });
    expect(query.mock.calls[1][0]).toBe("EXEC dbo.sp_GetPatientProfile @UserId = :userId");
  });

  it("does not parse an irrelevant GET body before route authentication", async () => {
    const res = await request(app).get("/api/v1/admin-profile/patients")
      .set("Content-Type", "application/json")
      .send("{");
    expect(res.status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it("GET /patients/2 returns the complete profile by id", async () => {
    query.mockResolvedValueOnce([{ StatusCode: 200, UserId: "1", Username: "x" }])
      .mockResolvedValueOnce([{ StatusCode: 200, UserId: "1", Allergies: "Dust" }]);
    const res = await request(app).get("/api/v1/admin-profile/patients/2").set("Authorization", adminToken);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ UserId: "1", Username: "x", Allergies: "Dust" });
    expect(query.mock.calls[0][0]).toBe("EXEC dbo.sp_AdminViewPatientProfile @AdminUserId = :adminUserId, @PatientId = :id");
    expect(query.mock.calls[0][1].replacements).toEqual({ adminUserId: 1, id: 2 });
    expect(query.mock.calls[1][0]).toBe("EXEC dbo.sp_GetPatientProfile @UserId = :userId");
  });

  it("GET /doctors/5 calls the parameterless SP, picks id 5 and formats times as HH:mm", async () => {
    query.mockResolvedValue([
      { StatusCode: 200, id: "4", StartTime: null, EndTime: null },
      { StatusCode: 200, id: "5", DayOfWeek: "Monday", StartTime: new Date("1970-01-01T09:00:00Z"), EndTime: new Date("1970-01-01T18:00:00Z") },
    ]);
    const res = await request(app).get("/api/v1/admin-profile/doctors/5").set("Authorization", adminToken);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ id: "5", DayOfWeek: "Monday", StartTime: "09:00", EndTime: "18:00" });
    expect(query.mock.calls[0][0]).toBe("EXEC dbo.usp_DoctorAvailability_AdminView");
  });

  it("finds a patient by username in the full list (the SP has no @Username)", async () => {
    query.mockResolvedValue([{ StatusCode: 200, PatientId: 1, Username: "ravi" }, { StatusCode: 200, PatientId: 2, Username: "Eleanor" }]);
    const res = await request(app).get("/api/v1/admin-profile/patients/eleanor").set("Authorization", adminToken);
    expect(res.body.data).toEqual({ PatientId: 2, Username: "Eleanor" });
    expect(query.mock.calls[0][1].replacements).toEqual({ adminUserId: 1, id: null });
  });

  it("says so when the SP returns no Username to match on", async () => {
    query.mockResolvedValue([{ StatusCode: 200, DoctorId: 1, DoctorName: "John" }]);
    const res = await request(app).get("/api/v1/admin-profile/doctors/drjohn").set("Authorization", adminToken);
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/Use the id/);
  });

  it("returns 404 for an unknown record", async () => {
    query.mockResolvedValue([]);
    const res = await request(app).get("/api/v1/admin-profile/doctors/nobody").set("Authorization", adminToken);
    expect(res.status).toBe(404);
    expect(res.body.message).toBe("Doctor not found.");
  });

  it("rejects a too-short key and other roles before calling the database", async () => {
    expect((await request(app).get("/api/v1/admin-profile/patients/ab").set("Authorization", adminToken)).status).toBe(422);
    expect((await request(app).get("/api/v1/admin-profile/patients").set("Authorization", doctorToken)).status).toBe(403);
    expect(query).not.toHaveBeenCalled();
  });
});

describe("/api/v1/superadmin/patients", () => {
  let query;
  beforeEach(() => { query = jest.spyOn(sequelize, "query"); });
  afterEach(() => jest.restoreAllMocks());

  const adminRow = { StatusCode: 200, PatientId: "41", UserId: "112", Username: "acer", FirstName: "acer", Phone: "+918777777777" };
  const fullRow = {
    StatusCode: 200, PatientId: "41", UserId: "112", PatientMRN: "PATMGB2X1Y4", FirstName: "acer", LastName: null, Phone: "+918777777777",
    Height: 172, Weight: 68, Allergies: "Dust", RelativeName: "Suresh", RelativeRelationship: "Father", RelativePhone: "9000000012",
  };

  it("returns the complete profile (same procedure the patient uses) by id or username", async () => {
    for (const key of ["41", "acer"]) {
      query.mockReset();
      query.mockResolvedValueOnce([adminRow]).mockResolvedValueOnce([fullRow]);
      const res = await request(app).get(`/api/v1/superadmin/patients/${key}`).set("Authorization", superAdminToken);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        Username: "acer", PatientMRN: "PATMGB2X1Y4", FullName: "acer", Height: 172, Weight: 68,
        Allergies: "Dust", RelativeName: "Suresh", RelativeRelationship: "Father", RelativePhone: "9000000012",
      });
      expect(query.mock.calls[1][0]).toBe("EXEC dbo.sp_GetPatientProfile @UserId = :userId");
      expect(query.mock.calls[1][1].replacements).toEqual({ userId: "112" });
    }
  });

  it("lists all patients with the complete profile; guests and missing profiles keep the summary", async () => {
    const guest = { StatusCode: 200, PatientId: "50", UserId: null, FirstName: "guest" };
    const noProfile = { StatusCode: 200, PatientId: "60", UserId: "130", FirstName: "ghost" };
    query.mockImplementation(async (sql, { replacements }) => {
      if (sql.includes("sp_AdminViewPatientProfile")) return [adminRow, guest, noProfile];
      if (replacements.userId === "112") return [fullRow];
      return [{ StatusCode: 404, Message: "Patient profile not found." }];
    });
    const res = await request(app).get("/api/v1/superadmin/patients").set("Authorization", superAdminToken);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(3);
    // newest first: 60, 50, 41
    expect(res.body.data[0]).toEqual({ PatientId: "60", UserId: "130", FirstName: "ghost" });
    expect(res.body.data[1]).toEqual({ PatientId: "50", UserId: null, FirstName: "guest" });
    expect(res.body.data[2]).toMatchObject({ Username: "acer", PatientMRN: "PATMGB2X1Y4", Allergies: "Dust", RelativeName: "Suresh" });
    expect(query.mock.calls[0][1].replacements).toEqual({ adminUserId: 8, id: null });
  });

  it("a real database error in one profile fails the list instead of hiding it", async () => {
    query.mockImplementation(async (sql) => {
      if (sql.includes("sp_AdminViewPatientProfile")) return [adminRow];
      throw new Error("connection lost");
    });
    expect((await request(app).get("/api/v1/superadmin/patients").set("Authorization", superAdminToken)).status).toBe(500);
  });

  it("guest patient (no login, no UserId): returns the admin view fields only", async () => {
    query.mockResolvedValueOnce([{ ...adminRow, UserId: null, Username: null }]);
    const res = await request(app).get("/api/v1/superadmin/patients/41").set("Authorization", superAdminToken);
    expect(res.status).toBe(200);
    expect(res.body.data.PatientId).toBe("41");
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("404 when the patient doesn't exist", async () => {
    query.mockResolvedValueOnce([]);
    expect((await request(app).get("/api/v1/superadmin/patients/99").set("Authorization", superAdminToken)).status).toBe(404);
  });

  it("is open to Admin and SuperAdmin only", async () => {
    expect((await request(app).get("/api/v1/superadmin/patients")).status).toBe(401);
    expect((await request(app).get("/api/v1/superadmin/patients").set("Authorization", doctorToken)).status).toBe(403);
    expect(query).not.toHaveBeenCalled();
    query.mockResolvedValue([]);
    expect((await request(app).get("/api/v1/superadmin/patients").set("Authorization", adminToken)).status).toBe(200);
    expect((await request(app).get("/api/v1/superadmin/patients/5").set("Authorization", adminToken)).status).toBe(404); // reached the lookup
  });
});
