const request = require("supertest");
const { sequelize } = require("../src/config/database");
const app = require("../src/app");
const { signToken } = require("../src/utils/jwt");

const doctor = `Bearer ${signToken({ sub: 5, roleName: "Doctor" })}`;
const base = "/api/v1/doctor-appointments/151/documents";
const row = { DocumentId: 3, FileName: "rx.png", FilePath: "patients/9/rx.png", DocumentType: "Prescription" };

afterEach(() => jest.restoreAllMocks());

describe("doctor: patient documents", () => {
  it("lists without FilePath, passing the doctor from the token", async () => {
    const q = jest.spyOn(sequelize, "query").mockResolvedValue([row]);
    const res = await request(app).get(base).set("Authorization", doctor);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([{ DocumentId: 3, FileName: "rx.png", DocumentType: "Prescription" }]);
    expect(q.mock.calls[0][0]).toMatch(/sp_Doctor_GetPatientDocuments @LoggedInUserId = :userId, @AppointmentId = :id/);
    expect(q.mock.calls[0][1].replacements).toMatchObject({ userId: 5, id: 151 });
  });

  it("one document: 404 when the SP returns nothing; no FilePath otherwise", async () => {
    const q = jest.spyOn(sequelize, "query").mockResolvedValue([]);
    expect((await request(app).get(`${base}/3`).set("Authorization", doctor)).status).toBe(404);
    q.mockResolvedValue([row]);
    const res = await request(app).get(`${base}/3`).set("Authorization", doctor);
    expect(res.body.data.FilePath).toBeUndefined();
    expect(res.body.data.DocumentId).toBe(3);
  });

  it("download: 404 when the file is missing or the path leaves uploads", async () => {
    const q = jest.spyOn(sequelize, "query").mockResolvedValue([{ ...row, FilePath: "patients/9/missing-file.png" }]);
    expect((await request(app).get(`${base}/3/download`).set("Authorization", doctor)).status).toBe(404);
    q.mockResolvedValue([{ ...row, FilePath: "../../secret.txt" }]);
    expect((await request(app).get(`${base}/3/download`).set("Authorization", doctor)).status).toBe(404);
  });

  it("Doctor only", async () => {
    const patient = `Bearer ${signToken({ sub: 9, roleName: "Patient" })}`;
    expect((await request(app).get(base).set("Authorization", patient)).status).toBe(403);
  });
});
