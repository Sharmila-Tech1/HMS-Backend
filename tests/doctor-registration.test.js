const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const { comparePassword } = require("../src/utils/password");
const app = require("../src/app");

const superAdmin = `Bearer ${signToken({ sub: 1, roleName: "SuperAdmin" })}`;
const admin = `Bearer ${signToken({ sub: 2, roleName: "Admin" })}`;
const doctor = `Bearer ${signToken({ sub: 60, roleName: "Doctor" })}`;

// Exactly what the Doctor Registration form collects.
const form = {
  firstName: "Radhakrishnan", lastName: "K", gender: "Male", departmentId: 3, yearsOfExperience: 10,
  qualificationDegree: "MBBS, MD (Medicine), DM (Cardiology)", phone: "9876543210", email: "Radha.K@LunarHospitals.in",
  consultationFee: 1000, opdCabin: "OPD Suite 201", dutyStatus: "On Duty",
  availableDays: ["Mon", "Tue", "Wed", "Thu", "Fri"], opdStartTime: "09:00", opdEndTime: "14:00",
  registrationNumber: "KMC/84210/2014", username: "radhakrishnan.k", password: "Doctor@123",
};
const { username, password, ...profile } = form;

// Every shared parameter sp_RegisterDoctor / usp_Doctor_UpdateProfile / usp_Doctor_UpdateOwnProfile take, as the API sends them.
const dbProfile = {
  firstName: "Radhakrishnan", lastName: "K", gender: "Male", phone: "9876543210", email: "radha.k@lunarhospitals.in",
  qualification: "MBBS, MD (Medicine), DM (Cardiology)", departmentId: 3, yearsOfExperience: 10,
  consultationFee: 1000, availableDays: "Mon,Tue,Wed,Thu,Fri", opdStartTime: "09:00", opdEndTime: "14:00",
  opdCabin: "OPD Suite 201", dutyStatus: "On Duty", registrationNumber: "KMC/84210/2014", dateOfJoining: null, endOfWorkingDate: null, // the joining / last working dates: sent to sp_RegisterDoctor, CreateProfile and UpdateProfile (not UpdateOwnProfile)
};
const PARAMS = ["FirstName", "LastName", "Gender", "Phone", "Email", "Qualification", "DepartmentId", "YearsOfExperience",
  "ConsultationFee", "AvailableDays", "OpdStartTime", "OpdEndTime", "OpdCabin", "DutyStatus", "RegistrationNumber"];
const paramsOf = (sql) => [...sql.matchAll(/@(\w+)\s*=/g)].map((m) => m[1]);

describe("doctor registration (SuperAdmin) + doctor's own profile", () => {
  let query;
  beforeEach(() => {
    jest.spyOn(sequelize, "transaction");
    query = jest.spyOn(sequelize, "query")
      .mockResolvedValueOnce([{ StatusCode: 201, UserId: "60", DoctorId: "12", Message: "Doctor registered successfully" }]);
  });
  afterEach(() => jest.restoreAllMocks());

  it("registers account + profile with ONE sp_RegisterDoctor call and returns the DoctorId", async () => {
    const res = await request(app).post("/api/v1/doctor-auth/register").set("Authorization", superAdmin).send(form);

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ DoctorId: "12", UserId: "60", Username: "radhakrishnan.k" });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toContain("EXEC dbo.sp_RegisterDoctor");
    expect(paramsOf(query.mock.calls[0][0])).toEqual(["CreatedByUserId", "Username", "PasswordHash", "DoctorCode", ...PARAMS, "DateOfJoining", "EndOfWorkingDate"]);
    const { passwordHash, ...rest } = query.mock.calls[0][1].replacements;
    expect(rest).toEqual({ ...dbProfile, doctorCode: expect.stringMatching(/^DOC[0-9A-Z]+$/), username: "radhakrishnan.k", createdByUserId: 1 });
    expect(await comparePassword("Doctor@123", passwordHash)).toBe(true);
    expect(res.body.meta).toBeUndefined(); // nothing is "not saved" any more
  });

  it("passes the procedure's error through", async () => {
    query.mockReset().mockResolvedValueOnce([{ StatusCode: 409, Message: "Username already exists." }]);
    const res = await request(app).post("/api/v1/doctor-auth/register").set("Authorization", superAdmin).send(form);
    expect(res.status).toBe(409);
    expect(res.body.message).toBe("Username already exists.");
  });

  it("finds the DoctorId via the doctor list when the procedure doesn't return it", async () => {
    query.mockReset()
      .mockResolvedValueOnce([{ StatusCode: 201, UserId: "60", Message: "Doctor registered successfully" }])
      .mockResolvedValueOnce([{ DoctorId: "11", UserId: "29" }, { DoctorId: "12", UserId: "60" }]);
    const res = await request(app).post("/api/v1/doctor-auth/register").set("Authorization", superAdmin).send(form);
    expect(res.body.data.DoctorId).toBe("12");
  });

  it("validates the form before touching the database", async () => {
    const { firstName, consultationFee, qualificationDegree, gender, ...rest } = form;
    const bad = await request(app).post("/api/v1/doctor-auth/register").set("Authorization", superAdmin).send(rest);
    expect(bad.status).toBe(422);
    expect(bad.body.errors.map((e) => e.field).sort()).toEqual(["consultationFee", "firstName", "gender", "qualificationDegree"]);
    const badTime = await request(app).post("/api/v1/doctor-auth/register").set("Authorization", superAdmin)
      .send({ ...form, opdStartTime: "14:00", opdEndTime: "09:00" });
    expect(badTime.status).toBe(422);
    const badDay = await request(app).post("/api/v1/doctor-auth/register").set("Authorization", superAdmin).send({ ...form, availableDays: ["Monday"] });
    expect(badDay.status).toBe(422);
    expect(sequelize.transaction).not.toHaveBeenCalled();
  });

  it("only a SuperAdmin can register doctors; POST /doctor-profiles is gone", async () => {
    expect((await request(app).post("/api/v1/doctor-auth/register").send(form)).status).toBe(401);
    expect((await request(app).post("/api/v1/doctor-auth/register").set("Authorization", admin).send(form)).status).toBe(403);
    expect((await request(app).post("/api/v1/doctor-profiles").set("Authorization", superAdmin).send(form)).status).toBe(404);
  });

  it("returns SQL TIME columns as plain HH:mm, not 1970-01-01 dates", async () => {
    query.mockReset().mockResolvedValue([{ StatusCode: 200, DoctorId: "12", opdStartTime: new Date("1970-01-01T10:00:00.000Z"), opdEndTime: "1970-01-01T18:00:00.000Z", CreatedAt: new Date("2026-11-12T08:00:00.000Z") }]);
    const res = await request(app).get("/api/v1/doctor-profile").set("Authorization", doctor);
    expect(res.body.data).toMatchObject({ opdStartTime: "10:00", opdEndTime: "18:00", CreatedAt: "2026-11-12T08:00:00.000Z" });
  });

  it("a doctor gets and updates their own profile, user id from the token", async () => {
    query.mockReset().mockResolvedValue([{ StatusCode: 200, DoctorId: "12", UserId: "60", Message: "OK" }]);
    const got = await request(app).get("/api/v1/doctor-profile").set("Authorization", doctor);
    expect(got.status).toBe(200);
    expect(query.mock.calls[0][0]).toBe("EXEC dbo.usp_Doctor_GetProfileByUserId @UserId = :userId");
    expect(query.mock.calls[0][1].replacements).toEqual({ userId: 60 });

    const put = await request(app).put("/api/v1/doctor-profile").set("Authorization", doctor).send({ ...profile, consultationFee: 1200 });
    expect(put.status).toBe(200);
    expect(query.mock.calls[1][0]).toContain("EXEC dbo.usp_Doctor_UpdateOwnProfile @UserId = :userId");
    expect(paramsOf(query.mock.calls[1][0])).toEqual(["UserId", ...PARAMS]);
    expect(query.mock.calls[1][1].replacements).toEqual({ ...dbProfile, doctorCode: null, consultationFee: 1200, userId: 60 });
    expect((await request(app).get("/api/v1/doctor-profile").set("Authorization", superAdmin)).status).toBe(403);
  });
});

describe("SuperAdmin updates a doctor (PUT /doctor-profiles/:key)", () => {
  afterEach(() => jest.restoreAllMocks());

  it("sends every usp_Doctor_UpdateProfile parameter, keeping the doctor's current code when none is sent", async () => {
    const query = jest.spyOn(sequelize, "query").mockResolvedValue([{ StatusCode: 200, DoctorCode: "DOC123", Message: "Doctor updated." }]);
    const res = await request(app).put("/api/v1/doctor-profiles/12").set("Authorization", superAdmin).send({ ...profile, dutyStatus: "Off Duty" });
    expect(res.status).toBe(200);
    expect(query.mock.calls[0][0]).toContain("EXEC dbo.usp_Doctor_GetProfile ");
    expect(paramsOf(query.mock.calls[1][0])).toEqual(["LoggedInUserId", "DoctorId", "DoctorCode", ...PARAMS, "DateOfJoining", "EndOfWorkingDate"]);
    expect(query.mock.calls[1][1].replacements).toEqual({ ...dbProfile, dutyStatus: "Off Duty", loggedInUserId: 1, doctorId: 12, doctorCode: "DOC123" });

    query.mockClear();
    await request(app).put("/api/v1/doctor-profiles/12").set("Authorization", superAdmin).send({ ...profile, doctorCode: "DOC999" });
    expect(query).toHaveBeenCalledTimes(1); // code supplied: no extra profile read
    expect(query.mock.calls[0][1].replacements.doctorCode).toBe("DOC999");
    expect((await request(app).put("/api/v1/doctor-profiles/12").set("Authorization", superAdmin).send({ ...profile, gender: undefined })).status).toBe(422);
  });
});
