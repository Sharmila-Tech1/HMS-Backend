const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const pharmacist = `Bearer ${signToken({ sub: 12, roleName: "Pharmacist" })}`;
const superAdmin = `Bearer ${signToken({ sub: 1, roleName: "SuperAdmin" })}`;
const profile = { firstName: "Asha", lastName: "Reddy", phone: "9876543210", shiftStartTime: "09:00", shiftEndTime: "17:00" };
const saUpdate = { firstName: "Asha", lastName: "Rao", phone: "9876543210", email: "Asha@Test.com" };

describe("pharmacist profile", () => {
  let query;
  beforeEach(() => {
    query = jest.spyOn(sequelize, "query").mockResolvedValue([{ StatusCode: 200, PharmacistId: 3, Message: "Done." }]);
  });
  afterEach(() => jest.restoreAllMocks());

  it.each([
    ["get", "/pharmacist-profile", pharmacist, undefined, 200, "sp_GetPharmacistProfile @UserId = :userId", { userId: 12 }],
    ["put", "/superadmin/pharmacists", superAdmin, { ...profile, userId: 12 }, 200,
      "sp_UpdatePharmacistProfile @UserId = :userId, @FirstName = :firstName, @LastName = :lastName, @Phone = :phone, @ShiftStartTime = :shiftStartTime, @ShiftEndTime = :shiftEndTime, @UpdatedByUserId = :updatedByUserId",
      { ...profile, userId: 12, updatedByUserId: 1 }],
    ["put", "/pharmacist-profile", pharmacist, saUpdate, 200,
      "sp_UpdatePharmacistOwnProfile @UserId = :userId, @FirstName = :firstName, @LastName = :lastName, @Phone = :phone, @Email = :email",
      { userId: 12, firstName: "Asha", lastName: "Rao", phone: "9876543210", email: "asha@test.com" }],
    ["get", "/superadmin/pharmacists", superAdmin, undefined, 200, "sp_SuperAdmin_GetPharmacists @LoggedInUserId", { loggedInUserId: 1 }],
    ["get", "/superadmin/pharmacists/3", superAdmin, undefined, 200, "sp_SuperAdmin_GetPharmacistById", { loggedInUserId: 1, pharmacistId: 3 }],
    ["put", "/superadmin/pharmacists/3", superAdmin, saUpdate, 200, "sp_SuperAdmin_UpdatePharmacist",
      { loggedInUserId: 1, pharmacistId: 3, firstName: "Asha", lastName: "Rao", phone: "9876543210", email: "asha@test.com" }],
  ])("%s %s calls the procedure with exactly its parameters", async (method, path, token, body, status, sql, replacements) => {
    const res = await request(app)[method](`/api/v1${path}`).set("Authorization", token).send(body);
    expect(res.status).toBe(status);
    expect(query.mock.calls[0][0].replace(/\s+/g, " ")).toContain(`EXEC dbo.${sql}`);
    expect(query.mock.calls[0][1].replacements).toEqual(replacements);
  });

  it("returns SQL TIME shift columns as HH:mm", async () => {
    query.mockResolvedValue([{ StatusCode: 200, PharmacistId: 3, ShiftStartTime: new Date("1970-01-01T09:00:00Z"), ShiftEndTime: null }]);
    const res = await request(app).get("/api/v1/pharmacist-profile").set("Authorization", pharmacist);
    expect(res.body.data).toEqual({ PharmacistId: 3, ShiftStartTime: "09:00", ShiftEndTime: null });
  });

  it("lastName defaults to null; shift times are required", async () => {
    const put = (body) => request(app).put("/api/v1/superadmin/pharmacists").set("Authorization", superAdmin).send(body);
    await put({ userId: 12, firstName: "Asha", phone: "9876543210", shiftStartTime: "09:00", shiftEndTime: "17:00" });
    expect(query.mock.calls[0][1].replacements).toEqual({ firstName: "Asha", lastName: null, phone: "9876543210", shiftStartTime: "09:00", shiftEndTime: "17:00", userId: 12, updatedByUserId: 1 });
    const res = await put({ userId: 12, firstName: "Asha", phone: "9876543210" });
    expect(res.status).toBe(422);
    expect(res.body.errors.map((e) => e.field).sort()).toEqual(["shiftEndTime", "shiftStartTime"]);
  });

  it("404s when the procedure returns nothing, passes SP errors through", async () => {
    query.mockResolvedValue([]);
    expect((await request(app).get("/api/v1/pharmacist-profile").set("Authorization", pharmacist)).status).toBe(404);
    expect((await request(app).get("/api/v1/superadmin/pharmacists/9").set("Authorization", superAdmin)).status).toBe(404);
    query.mockResolvedValue([{ StatusCode: 409, Message: "Profile already exists." }]);
    expect((await request(app).put("/api/v1/superadmin/pharmacists").set("Authorization", superAdmin).send({ ...profile, userId: 12 })).status).toBe(409);
  });

  it("validates input and roles before calling the database", async () => {
    const post = (body) => request(app).put("/api/v1/superadmin/pharmacists").set("Authorization", superAdmin).send({ userId: 12, ...body });
    expect((await post({ phone: "9876543210" })).status).toBe(422); // no firstName
    expect((await request(app).put("/api/v1/superadmin/pharmacists").set("Authorization", superAdmin).send(profile)).status).toBe(422); // no userId
    expect((await request(app).post("/api/v1/superadmin/pharmacists").set("Authorization", superAdmin).send({ ...profile, userId: 12 })).status).toBe(404); // replaced by /pharmacist-auth/register
    expect((await request(app).put("/api/v1/pharmacist-profile").set("Authorization", pharmacist).send({ ...saUpdate, email: undefined })).status).toBe(422); // own update needs email
    expect((await request(app).put("/api/v1/pharmacist-profile").set("Authorization", superAdmin).send(saUpdate)).status).toBe(403);
    expect((await post({ ...profile, shiftStartTime: "9am" })).status).toBe(422);
    expect((await post({ ...profile, shiftStartTime: "18:00", shiftEndTime: "09:00" })).status).toBe(422);
    expect((await request(app).put("/api/v1/superadmin/pharmacists/3").set("Authorization", superAdmin).send({ ...saUpdate, email: "bad" })).status).toBe(422);
    expect((await request(app).get("/api/v1/superadmin/pharmacists/abc").set("Authorization", superAdmin)).status).toBe(422);
    expect((await request(app).get("/api/v1/pharmacist-profile").set("Authorization", superAdmin)).status).toBe(403);
    expect((await request(app).get("/api/v1/superadmin/pharmacists").set("Authorization", pharmacist)).status).toBe(403);
    expect(query).not.toHaveBeenCalled();
  });
});

describe("pharmacist registration (SuperAdmin)", () => {
  // Exactly what the Pharmacist Registration form sends (confirm password stays in the frontend).
  const form = { ...profile, email: "Asha.Reddy@Test.com", username: "pharm3", password: "Pharm@123" };
  const register = (body, token = superAdmin) => request(app).post("/api/v1/pharmacist-auth/register").set("Authorization", token).send(body);
  let query; let tx;
  beforeEach(() => {
    tx = { commit: jest.fn().mockResolvedValue(), rollback: jest.fn().mockResolvedValue() };
    jest.spyOn(sequelize, "transaction").mockResolvedValue(tx);
    query = jest.spyOn(sequelize, "query")
      .mockResolvedValueOnce([{ StatusCode: 201, UserId: "70", Message: "Pharmacist account created." }])
      .mockResolvedValueOnce([{ StatusCode: 201, PharmacistId: "4", Message: "Pharmacist profile created." }]);
  });
  afterEach(() => jest.restoreAllMocks());

  it("creates the account and the profile in one transaction", async () => {
    const res = await register(form);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ PharmacistId: "4", UserId: "70", Username: "pharm3", Email: "asha.reddy@test.com" });
    expect(query.mock.calls[0][0]).toContain("EXEC dbo.sp_CreatePharmacistAccount");
    expect(query.mock.calls[0][1].replacements).toMatchObject({ username: "pharm3", email: "asha.reddy@test.com", createdByUserId: 1 });
    expect(query.mock.calls[1][0]).toContain("EXEC dbo.sp_CreatePharmacistProfile");
    expect(query.mock.calls[1][1].replacements).toEqual({ ...profile, userId: "70", createdByUserId: 1 });
    expect(query.mock.calls.every(([, opts]) => opts.transaction === tx)).toBe(true);
    expect(tx.commit).toHaveBeenCalled();
  });

  it("rolls the account back if the profile fails", async () => {
    query.mockReset()
      .mockResolvedValueOnce([{ StatusCode: 201, UserId: "70" }])
      .mockResolvedValueOnce([{ StatusCode: 409, Message: "Phone already registered." }]);
    const res = await register(form);
    expect(res.status).toBe(409);
    expect(tx.rollback).toHaveBeenCalled();
    expect(tx.commit).not.toHaveBeenCalled();
  });

  it("validates the form and the token before touching the database", async () => {
    const { firstName, email, shiftStartTime, ...rest } = form;
    const bad = await register(rest);
    expect(bad.status).toBe(422);
    expect(bad.body.errors.map((e) => e.field).sort()).toEqual(["email", "firstName", "shiftStartTime"]);
    expect((await register({ ...form, shiftStartTime: "17:00", shiftEndTime: "09:00" })).status).toBe(422);
    expect((await register(form, pharmacist)).status).toBe(403);
    expect((await request(app).post("/api/v1/pharmacist-auth/register").send(form)).status).toBe(401);
    expect(sequelize.transaction).not.toHaveBeenCalled();
  });
});
