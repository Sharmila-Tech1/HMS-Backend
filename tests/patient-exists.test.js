const request = require("supertest");
const { sequelize } = require("../src/config/database");
const app = require("../src/app");

const url = "/api/v1/patient-auth/patient-exists?firstName=Ravi&lastName=Kumar&phone=9876543210";

describe("GET /patient-auth/patient-exists", () => {
  afterEach(() => jest.restoreAllMocks());

  it("says exists when name + phone match", async () => {
    jest.spyOn(sequelize, "query").mockResolvedValue([{ id: 3 }]);
    const res = await request(app).get(url);
    expect(res.status).toBe(200);
    expect(res.body.data.exists).toBe(true);
  });

  it("says not found otherwise", async () => {
    jest.spyOn(sequelize, "query").mockResolvedValue([]);
    expect((await request(app).get(url)).body.data.exists).toBe(false);
  });

  it("rejects a missing phone", async () => {
    expect((await request(app).get("/api/v1/patient-auth/patient-exists?firstName=Ravi")).status).toBe(422);
  });
});
