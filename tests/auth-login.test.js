const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { hashPassword } = require("../src/utils/password");
const { verifyToken } = require("../src/utils/jwt");
const app = require("../src/app");

let hash;
beforeAll(async () => { hash = await hashPassword("Secret@123"); });
afterEach(() => jest.restoreAllMocks());

const account = (roleName, extra = {}) => ({
  id: 7, username: "ravi", email: "ravi@care.com", passwordHash: hash, isActive: true, isLocked: false, roleName, ...extra,
});
const dbReturns = (...rows) => jest.spyOn(sequelize, "query").mockResolvedValue(rows);
const login = (path, body = { usernameOrEmail: "ravi", password: "Secret@123" }) => request(app).post(`/api/v1/auth/${path}`).send(body);

describe("POST /auth/login (SuperAdmin and Admin only)", () => {
  it.each(["Doctor", "Pharmacist", "Patient"])("refuses a %s: 403, no token (they use their own module login)", async (role) => {
    dbReturns(account(role));
    const res = await login("login");
    expect(res.status).toBe(200); // outcome is data.StatusCode, like every login
    expect(res.body.data).toMatchObject({ StatusCode: 403, RoleName: role, Message: "This login is for SuperAdmin and Admin accounts only. Use your own module's login." });
    expect(res.body.data).not.toHaveProperty("token");
  });

  it.each(["SuperAdmin", "Admin"])("logs a %s in and returns their role + a token for that role", async (role) => {
    dbReturns(account(role));
    const res = await login("login");
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ StatusCode: 200, RoleName: role, Username: "ravi" });
    expect(verifyToken(res.body.data.token)).toMatchObject({ sub: 7, roleName: role });
  });

  it("the token opens that role's module only", async () => {
    dbReturns(account("Admin"));
    const { token } = (await login("login")).body.data;
    jest.restoreAllMocks();
    dbReturns(); // empty lists
    const auth = { Authorization: `Bearer ${token}` };
    expect((await request(app).get("/api/v1/admin-profile/patients").set(auth)).status).toBe(200);
    expect((await request(app).get("/api/v1/superadmin/users").set(auth)).status).toBe(403);
  });

  it("works with the email too", async () => {
    const query = dbReturns(account("SuperAdmin"));
    await login("login", { usernameOrEmail: "ravi@care.com", password: "Secret@123" });
    expect(query.mock.calls[0][1].replacements).toEqual({ value: "ravi@care.com" });
  });

  it.each([
    ["wrong password", () => [account("Admin")], { password: "Wrong@123" }, 401],
    ["account with no password hash", () => [account("Admin", { passwordHash: null })], {}, 401],
    ["unknown user", () => [], {}, 404],
    ["locked account", () => [account("Admin", { isLocked: true })], {}, 423],
    ["inactive account", () => [account("Admin", { isActive: false })], {}, 403],
    ["account with no active role", () => [account(null)], {}, 403],
  ])("%s -> its data.StatusCode, no token", async (_, rows, body, code) => {
    dbReturns(...rows());
    const res = await login("login", { usernameOrEmail: "ravi", password: "Secret@123", ...body });
    expect(res.status).toBe(200); // same contract as the other logins: the outcome is data.StatusCode
    expect(res.body.data.StatusCode).toBe(code);
    expect(res.body.data).not.toHaveProperty("token");
  });

  it("a user with two roles gets their SuperAdmin/Admin role", async () => {
    dbReturns({ ...account(null) }, account("Doctor"), account("Admin"));
    expect((await login("login")).body.data.RoleName).toBe("Admin");
  });

  it("validates the body", async () => {
    expect((await login("login", { password: "Secret@123" })).status).toBe(422);
    expect((await login("login", { usernameOrEmail: "ravi", password: "123" })).status).toBe(422);
  });
});

describe("role-specific logins still work as before", () => {
  it("admin-login accepts an Admin and refuses a SuperAdmin", async () => {
    dbReturns(account("Admin"));
    expect((await login("admin-login")).body.data).toMatchObject({ StatusCode: 200, RoleName: "Admin" });
    jest.restoreAllMocks();
    dbReturns(account("SuperAdmin"));
    expect((await login("admin-login")).body.data).toMatchObject({ StatusCode: 403, Message: "This account is not a Admin account." });
  });

  it("superadmin-login picks the SuperAdmin role of a two-role user", async () => {
    dbReturns(account("Admin"), account("SuperAdmin"));
    expect((await login("superadmin-login")).body.data).toMatchObject({ StatusCode: 200, RoleName: "SuperAdmin" });
  });
});
