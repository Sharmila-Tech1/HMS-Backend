const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const rules = require("../src/utils/rules");
const app = require("../src/app");

const ok = (schema, v) => !schema.validate(v).error;
const superAdmin = `Bearer ${signToken({ sub: 1, roleName: "SuperAdmin" })}`;

describe("shared field rules", () => {
  it("phone: 7-15 digits, optional +, spaces or hyphens", () => {
    ["9876543210", "+91 98765 43210", "040-23456789"].forEach((v) => expect(ok(rules.phone, v)).toBe(true));
    ["999", "abcdefghij", "98765@43210", "+", "12345678901234567890123"].forEach((v) => expect(ok(rules.phone, v)).toBe(false));
  });

  it("person name: letters, spaces and . ' - only", () => {
    ["Asha", "Mary-Jane O'Neil", "Dr. Rao", "Ravi Kumar"].forEach((v) => expect(ok(rules.personName(50), v)).toBe(true));
    ["R2D2", "<script>", "12345", "-Asha"].forEach((v) => expect(ok(rules.personName(50), v)).toBe(false));
    expect(ok(rules.personName(5), "Abcdefg")).toBe(false);
  });

  it("username: letters, numbers and . _ - only", () => {
    ["admin1", "dr.rao_01", "a-b"].forEach((v) => expect(ok(rules.username, v)).toBe(true));
    ["ab", "has space", "a@b", "a/b"].forEach((v) => expect(ok(rules.username, v)).toBe(false));
  });

  it("new password: 8+ chars with upper, lower and a number", () => {
    ["Secret@123", "Abcdefg1"].forEach((v) => expect(ok(rules.strongPassword, v)).toBe(true));
    ["short1A", "alllowercase1", "ALLUPPERCASE1", "NoNumbersHere"].forEach((v) => expect(ok(rules.strongPassword, v)).toBe(false));
  });
});

describe("SuperAdmin routes use the rules", () => {
  beforeEach(() => jest.spyOn(sequelize, "query").mockResolvedValue([{ StatusCode: 200, Message: "Done." }]));
  afterEach(() => jest.restoreAllMocks());
  const call = (method, path, body) => request(app)[method](`/api/v1${path}`).set("Authorization", superAdmin).send(body);

  it("password reset refuses a weak password", async () => {
    const res = await call("patch", "/superadmin/users/8/password", { newPassword: "weakpass" });
    expect(res.status).toBe(422);
    expect(res.body.errors[0].field).toBe("newPassword");
  });

  it("user update refuses a username with spaces", async () => {
    const res = await call("put", "/superadmin/users/8", { username: "has space", email: "a@b.com" });
    expect(res.status).toBe(422);
  });

  it("doctor registration refuses a bad phone and a name with digits", async () => {
    const res = await call("post", "/doctor-auth/register", { firstName: "R2D2", phone: "999", username: "dr.one", password: "Doctor@123", email: "a@b.com" });
    expect(res.status).toBe(422);
    const fields = res.body.errors.map((e) => e.field);
    expect(fields).toEqual(expect.arrayContaining(["firstName", "phone"]));
  });
});

describe("person names in other scripts", () => {
  const { personName } = require("../src/utils/rules");
  it.each(["రవి కుమార్", "रवि कुमार", "José Núñez", "O’Neil", "Mary-Jane O'Neil"])("%s is a valid name", (n) => {
    expect(personName(100).validate(n).error).toBeUndefined();
  });
  it.each(["R2D2", "ravi_k", "<b>x</b>", "1Ravi"])("%s is refused", (n) => {
    expect(personName(100).validate(n).error).toBeDefined();
  });
});
