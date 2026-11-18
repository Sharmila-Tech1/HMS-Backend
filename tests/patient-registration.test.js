const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const { comparePassword } = require("../src/utils/password");
const app = require("../src/app");

const superAdmin = `Bearer ${signToken({ sub: 1, roleName: "SuperAdmin" })}`;
const admin = `Bearer ${signToken({ sub: 2, roleName: "Admin" })}`;
const patient = `Bearer ${signToken({ sub: 50, roleName: "Patient" })}`;

// Exactly what the registration form collects.
const form = {
  username: "daniel", password: "Daniel@123", email: "Daniel@Gmail.com",
  firstName: "Daniel", lastName: "Kumar", gender: "Male", dateOfBirth: "1990-01-01", phone: "8989898989",
  address: "#142, 12th Main, Indiranagar, Bengaluru 560038", bloodGroup: null, allergies: null,
  relativeName: "Rajesh", relativeRelationship: "Friend / Caregiver", relativePhone: "9898989898",
  department: "Neurology & Neurosurgery", doctorId: 4, admissionType: "Outpatient (OPD)", chiefComplaint: "Headache",
};

// Every parameter of sp_RegisterPatient, as the DB team defined it.
const SP_PARAMS = ["CreatedByUserId", "Username", "Email", "PasswordHash", "FirstName", "LastName", "Gender", "DateOfBirth", "Phone", "Address",
  "BloodGroup", "Allergies", "Height", "Weight", "PatientMRN", "RelativeName", "RelativeRelationship", "RelativePhone"];

describe("patient registration (sp_RegisterPatient)", () => {
  let query;
  beforeEach(() => {
    query = jest.spyOn(sequelize, "query").mockResolvedValue([
      { StatusCode: 201, UserId: "50", PatientId: "9", PatientMRN: "PATMGB2X1Y4", Message: "Patient registered successfully." },
    ]);
  });
  afterEach(() => jest.restoreAllMocks());

  it.each([
    ["self-signup (no token)", undefined, null],
    ["SuperAdmin (with token)", superAdmin, 1],
    ["Admin (with token)", admin, 2],
  ])("%s registers account + profile with one procedure call", async (_, token, createdByUserId) => {
    const req = request(app).post("/api/v1/patient-auth/register");
    const res = await (token ? req.set("Authorization", token) : req).send(form);

    expect(res.status).toBe(201);
    expect(res.body.message).toBe("Patient registered successfully.");
    expect(res.body.data).toMatchObject({ UserId: "50", PatientId: "9", Username: "daniel" });
    expect(query).toHaveBeenCalledTimes(1);

    const [sql, { replacements }] = query.mock.calls[0];
    expect(sql).toMatch(/^EXEC dbo\.sp_RegisterPatient /);
    expect([...sql.matchAll(/@(\w+)\s*=/g)].map((m) => m[1]).sort()).toEqual([...SP_PARAMS].sort());
    expect(replacements).toMatchObject({
      username: "daniel", email: "daniel@gmail.com", firstName: "Daniel", lastName: "Kumar",
      relativeName: "Rajesh", relativeRelationship: "Friend / Caregiver", relativePhone: "9898989898",
    });
    expect(replacements.createdByUserId).toBe(createdByUserId); // who registered: staff user id, or null for self-signup
    expect(replacements.patientMrn).toMatch(/^PAT[0-9A-Z]{8}$/);
    expect(replacements).not.toHaveProperty("password");
    expect(await comparePassword("Daniel@123", replacements.passwordHash)).toBe(true);
    expect(res.body.meta.notSaved).toEqual(["department", "doctorId", "admissionType", "chiefComplaint"]);
  });

  it("passes the procedure's error through (e.g. username taken)", async () => {
    query.mockResolvedValue([{ StatusCode: 409, Message: "Username already exists." }]);
    const res = await request(app).post("/api/v1/patient-auth/register").send(form);
    expect(res.status).toBe(409);
    expect(res.body.message).toBe("Username already exists.");
  });

  it("validates the whole form, relative details included, before touching the database", async () => {
    const { gender, dateOfBirth, address, password, relativeName, relativePhone, ...rest } = form;
    const res = await request(app).post("/api/v1/patient-auth/register").send(rest);
    expect(res.status).toBe(422);
    expect(res.body.errors.map((e) => e.field).sort())
      .toEqual(["address", "dateOfBirth", "gender", "password", "relativeName", "relativePhone"]);
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects a token that isn't a valid SuperAdmin / Admin token, instead of treating it as self-signup", async () => {
    const reg = (auth) => request(app).post("/api/v1/patient-auth/register").set("Authorization", auth).send(form);
    const doctor = `Bearer ${signToken({ sub: 3, roleName: "Doctor" })}`;
    expect((await reg(doctor)).status).toBe(403);
    expect((await reg(patient)).status).toBe(403);
    expect((await reg("Bearer not-a-real-token")).status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it("the old /superadmin/patients endpoint is gone", async () => {
    expect((await request(app).post("/api/v1/superadmin/patients").set("Authorization", superAdmin).send(form)).status).toBe(404);
  });

  it("POST /patient-profile no longer exists (the profile comes from registration)", async () => {
    expect((await request(app).post("/api/v1/patient-profile").set("Authorization", patient).send(form)).status).toBe(404);
  });

  it("PUT /patient-profile now sends the relative fields to sp_UpdatePatientProfile", async () => {
    const { username, password, department, doctorId, admissionType, chiefComplaint, ...profile } = form;
    query.mockResolvedValue([{ StatusCode: 200, Message: "Patient profile updated successfully." }]);
    const res = await request(app).put("/api/v1/patient-profile").set("Authorization", patient).send({ ...profile, bloodGroup: "O+" });
    expect(res.status).toBe(200);
    const [sql, { replacements }] = query.mock.calls[0];
    expect(sql).toContain("@RelativeName = :relativeName, @RelativeRelationship = :relativeRelationship, @RelativePhone = :relativePhone");
    expect(replacements).toMatchObject({ userId: 50, relativeName: "Rajesh", relativePhone: "9898989898" });
  });
});
