const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const patientToken = `Bearer ${signToken({ sub: 8, roleName: "Patient" })}`;
const adminToken = `Bearer ${signToken({ sub: 1, roleName: "Admin" })}`;
const profile = { firstName: "Eleanor", lastName: "Shah", phone: "9876543210", dateOfBirth: "2000-05-15", bloodGroup: "O+", gender: "Female", address: "Hyderabad", height: 165, weight: 60 };

describe("/api/v1/patient-profile", () => {
  let query;
  beforeEach(() => { query = jest.spyOn(sequelize, "query"); });
  afterEach(() => jest.restoreAllMocks());

  it("returns the profile with PatientId, UserId and the SP's message", async () => {
    query.mockResolvedValue([{ StatusCode: 200, PatientId: "2", UserId: "8", PatientMRN: "PAT001", Message: "Patient profile retrieved successfully." }]);
    const res = await request(app).get("/api/v1/patient-profile").set("Authorization", patientToken);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ PatientId: "2", UserId: "8", PatientMRN: "PAT001" });
    expect(res.body.message).toBe("Patient profile retrieved successfully.");
  });

  it("returns FullName and passes firstName / lastName to sp_UpdatePatientProfile", async () => {
    query.mockResolvedValue([{ StatusCode: 200, FirstName: "Sai", LastName: "Ram Kumar" }]);
    const got = await request(app).get("/api/v1/patient-profile").set("Authorization", patientToken);
    expect(got.body.data.FullName).toBe("Sai Ram Kumar");

    await request(app).put("/api/v1/patient-profile").set("Authorization", patientToken).send({ ...profile, firstName: " Sai ", lastName: "Ram Kumar" });
    expect(query.mock.calls[1][1].replacements).toMatchObject({ firstName: "Sai", lastName: "Ram Kumar" });
    await request(app).put("/api/v1/patient-profile").set("Authorization", patientToken).send({ ...profile, firstName: "Daniel", lastName: "" });
    expect(query.mock.calls[2][1].replacements).toMatchObject({ firstName: "Daniel", lastName: null });
  });

  it("passes the SP's 404 through", async () => {
    query.mockResolvedValue([{ StatusCode: 404, Message: "Patient profile not found." }]);
    const res = await request(app).put("/api/v1/patient-profile").set("Authorization", patientToken).send(profile);
    expect(res.status).toBe(404);
  });

  it("rejects bad blood group and future birth date before calling the database", async () => {
    const res = await request(app).put("/api/v1/patient-profile").set("Authorization", patientToken)
      .send({ ...profile, bloodGroup: "Z+", dateOfBirth: "2999-01-01" });
    expect(res.status).toBe(422);
    expect(res.body.errors.map((e) => e.field).sort()).toEqual(["bloodGroup", "dateOfBirth"]);
    expect(query).not.toHaveBeenCalled();
  });

  it("requires the fields the procedures require (dateOfBirth, gender, address, bloodGroup)", async () => {
    const { dateOfBirth, gender, address, bloodGroup, ...rest } = profile;
    const res = await request(app).put("/api/v1/patient-profile").set("Authorization", patientToken).send(rest);
    expect(res.status).toBe(422);
    expect(res.body.errors.map((e) => e.field).sort()).toEqual(["address", "bloodGroup", "dateOfBirth", "gender"]);
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects non-patient tokens", async () => {
    const res = await request(app).get("/api/v1/patient-profile").set("Authorization", adminToken);
    expect(res.status).toBe(403);
    expect(query).not.toHaveBeenCalled();
  });
});
