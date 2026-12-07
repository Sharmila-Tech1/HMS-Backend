const request = require("supertest");

process.env.LOGIN_SOURCE_LIMIT = "4";
process.env.LOGIN_ACCOUNT_LIMIT = "2";
process.env.REGISTRATION_SOURCE_LIMIT = "2";
process.env.BOOKING_SOURCE_LIMIT = "2";
process.env.RATE_LIMIT_WINDOW_MS = "1000";

const app = require("../src/app");
const { sequelize } = require("../src/config/database");

afterEach(() => jest.restoreAllMocks());

function post(path, body = {}) {
  return request(app).post(`/api/v1/${path}`).send(body);
}

test("shares the account limit across aliases and login modules, then applies the shared source limit", async () => {
  const query = jest.spyOn(sequelize, "query").mockImplementation((sql) => {
    if (sql.includes("sp_GetPatientForLogin")) {
      return Promise.resolve([{ UserId: 7, IsActive: true }]);
    }
    return Promise.resolve([{ id: 7, isActive: true, roleName: "Admin" }]);
  });

  const password = "wrong-password";
  const first = await post("auth/admin-login", { usernameOrEmail: "ravi", password });
  expect(first.body.data.StatusCode).toBe(401);
  const second = await post("auth/login", { usernameOrEmail: "ravi@example.com", password });
  expect(second.body.data.StatusCode).toBe(401);

  const blockedAccount = await post("patient-auth/login", { usernameOrEmail: "ravi", password });
  expect(blockedAccount.status).toBe(429);
  expect(Number(blockedAccount.headers["retry-after"])).toBeGreaterThan(0);

  expect((await post("doctor-auth/login")).status).toBe(422);
  const blockedSource = await post("pharmacist-auth/login");
  expect(blockedSource.status).toBe(429);
  expect(Number(blockedSource.headers["retry-after"])).toBeGreaterThan(0);
  expect(query).toHaveBeenCalledTimes(3);

  await new Promise((resolve) => setTimeout(resolve, 1100));
  const retried = await post("auth/admin-login", { usernameOrEmail: "ravi", password });
  expect(retried.status).toBe(200);
  expect(retried.body.data.StatusCode).toBe(401);
});

test("gives public registration and guest booking independent source limits", async () => {
  for (const path of ["patient-auth/register", "patient-appointments/book-from-landing"]) {
    expect((await post(path)).status).toBe(422);
    expect((await post(path)).status).toBe(422);
    const blocked = await post(path);
    expect(blocked.status).toBe(429);
    expect(blocked.body.success).toBe(false);
  }
});