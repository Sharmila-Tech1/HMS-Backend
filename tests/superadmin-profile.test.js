const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const superAdminToken = `Bearer ${signToken({ sub: 8, roleName: "SuperAdmin" })}`;

// The /superadmin-profile create/get/update APIs were removed on purpose.
describe("/api/v1/superadmin-profile (removed)", () => {
  afterEach(() => jest.restoreAllMocks());

  it.each(["post", "get", "put"])("%s answers 404 and never reaches the database", async (method) => {
    const query = jest.spyOn(sequelize, "query");
    const res = await request(app)[method]("/api/v1/superadmin-profile").set("Authorization", superAdminToken).send({ firstName: "System", phone: "9999999999" });
    expect(res.status).toBe(404);
    expect(query).not.toHaveBeenCalled();
  });
});
