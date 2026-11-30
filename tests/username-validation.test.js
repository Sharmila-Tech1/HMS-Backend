const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const check = (u) => request(app).get(`/api/v1/patient-auth/username-available?username=${encodeURIComponent(u)}`);
const staff = `Bearer ${signToken({ sub: 1, roleName: "SuperAdmin" })}`;

describe("username rule (same rule for every module)", () => {
  beforeEach(() => jest.spyOn(sequelize, "query").mockResolvedValue([]));
  afterEach(() => jest.restoreAllMocks());

  it.each(["ravi", "ravi01", "ravi.kumar", "Dr_Ravi-1", "abc", "a".repeat(50)])("%s is accepted", async (u) => {
    expect((await check(u)).status).toBe(200);
  });

  it.each([
    ["ab", "too short"], ["a".repeat(51), "too long"], ["has space", "space"], ["ravi@home", "@ sign"], ["rávi", "accented letter"],
    ["<b>x</b>", "markup"], ["123456", "only digits"], ["1ravi", "starts with a number"], [".ravi", "starts with a dot"],
    ["ravi.", "ends with a dot"], ["ravi-", "ends with a hyphen"], ["ra..vi", "two dots in a row"], ["ra._vi", "two special characters in a row"],
    ["admin", "reserved"], ["SuperAdmin", "reserved (any case)"], ["root", "reserved"],
  ])("%s is refused (%s)", async (u) => {
    const res = await check(u);
    expect(res.status).toBe(422);
    expect(res.body.errors.map((e) => e.field)).toContain("username");
  });

  it("a missing username is refused", async () => {
    expect((await request(app).get("/api/v1/patient-auth/username-available")).status).toBe(422);
  });

  it("create and update routes use the same rule", async () => {
    const reg = await request(app).post("/api/v1/patient-auth/register").send({ username: "1patient", password: "Secret@123", email: "a@b.com" });
    expect(reg.status).toBe(422);
    expect(reg.body.errors.map((e) => e.field)).toContain("username");
    const upd = (username) => request(app).put("/api/v1/superadmin/users/8").set("Authorization", staff).send({ username, email: "a@b.com" });
    expect((await upd("admin")).status).toBe(422);
    expect((await upd("ra..vi")).status).toBe(422);
  });

  it("a username in a URL key is checked, a numeric key is an id", async () => {
    const get = (key) => request(app).get(`/api/v1/admin-profile/patients/${encodeURIComponent(key)}`).set("Authorization", `Bearer ${signToken({ sub: 2, roleName: "Admin" })}`);
    expect((await get("has space")).status).toBe(422);
    expect((await get("ra")).status).toBe(422);
    expect((await get("<x>")).status).toBe(422);
  });
});
