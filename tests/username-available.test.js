const request = require("supertest");
const { sequelize } = require("../src/config/database");
const app = require("../src/app");

describe("GET /patient-auth/username-available", () => {
  afterEach(() => jest.restoreAllMocks());

  it("says taken when the username exists", async () => {
    jest.spyOn(sequelize, "query").mockResolvedValue([{ id: 7 }]);
    const res = await request(app).get("/api/v1/patient-auth/username-available?username=ravi01");
    expect(res.status).toBe(200);
    expect(res.body.data.available).toBe(false);
    expect(res.body.message).toBe("Username already exists.");
  });

  it("says available when it does not", async () => {
    jest.spyOn(sequelize, "query").mockResolvedValue([]);
    const res = await request(app).get("/api/v1/patient-auth/username-available?username=newuser");
    expect(res.body.data.available).toBe(true);
  });

  it("rejects a missing username", async () => {
    const res = await request(app).get("/api/v1/patient-auth/username-available");
    expect(res.status).toBe(422);
  });
});
