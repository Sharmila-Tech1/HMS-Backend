const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const pharmacist = `Bearer ${signToken({ sub: 12, roleName: "Pharmacist" })}`;
const patient = `Bearer ${signToken({ sub: 40, roleName: "Patient" })}`;
const api = (method, path, token = pharmacist) => request(app)[method](`/api/v1/pharmacy-expiry${path}`).set("Authorization", token);

describe("pharmacy expiry tracking", () => {
  let query;
  beforeEach(() => {
    query = jest.spyOn(sequelize, "query").mockResolvedValue([{ success: true, StatusCode: 200, message: "Done." }]);
  });
  afterEach(() => jest.restoreAllMocks());

  const sqlOf = (i = 0) => query.mock.calls[i][0].replace(/\s+/g, " ");
  const paramsOf = (i = 0) => query.mock.calls[i][1].replacements;

  it.each([
    ["get", "/batches?bucket=30", undefined, "sp_GetExpiringBatches @LoggedInUserId = :loggedInUserId, @ExpiryBucket = :bucket", { loggedInUserId: 12, bucket: "WITHIN_30_DAYS" }],
    ["get", "/batches?bucket=", undefined, "sp_GetExpiringBatches", { loggedInUserId: 12, bucket: "ALL" }],
    ["get", "/batches", undefined, "sp_GetExpiringBatches", { loggedInUserId: 12, bucket: "ALL" }],
    ["get", "/batches?bucket=expired", undefined, "sp_GetExpiringBatches", { loggedInUserId: 12, bucket: "EXPIRED" }],
    ["get", "/batches?bucket=7", undefined, "sp_GetExpiringBatches", { loggedInUserId: 12, bucket: "WITHIN_7_DAYS" }],
    ["get", "/batches?bucket=90", undefined, "sp_GetExpiringBatches", { loggedInUserId: 12, bucket: "WITHIN_90_DAYS" }],
    ["get", "/batches?bucket=90plus", undefined, "sp_GetExpiringBatches", { loggedInUserId: 12, bucket: "OVER_90_DAYS" }],
    ["get", "/batches?bucket=within_30_days", undefined, "sp_GetExpiringBatches", { loggedInUserId: 12, bucket: "WITHIN_30_DAYS" }],
    ["get", "/returns?status=Pending", undefined, "sp_GetSupplierReturns @LoggedInUserId = :loggedInUserId, @Status = :status", { loggedInUserId: 12, status: "Pending" }],
    ["get", "/returns", undefined, "sp_GetSupplierReturns", { loggedInUserId: 12, status: null }],
    ["patch", "/returns/5/status", { status: "Dispatched", notes: "Courier AWB 123" },
      "sp_UpdateSupplierReturnStatus @LoggedInUserId = :loggedInUserId, @ReturnId = :returnId, @NewStatus = :status, @Notes = :notes",
      { loggedInUserId: 12, returnId: 5, status: "Dispatched", notes: "Courier AWB 123" }],
  ])("%s %s calls the procedure with exactly its parameters", async (method, path, body, sql, replacements) => {
    const res = await api(method, path).send(body);
    expect(res.status).toBe(200);
    expect(sqlOf()).toContain(`EXEC dbo.${sql}`);
    expect(paramsOf()).toEqual(replacements);
  });

  it("creates a supplier return", async () => {
    query.mockResolvedValue([{ success: true, StatusCode: 201, message: "Return RET-1001 created.", ReturnId: 9 }]);
    const res = await api("post", "/returns").send({ batchId: 4, quantity: 30, reason: "Batch expired", source: "Cipla Ltd." });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ message: "Return RET-1001 created.", data: { ReturnId: 9 } });
    expect(sqlOf()).toContain("EXEC dbo.sp_CreateSupplierReturn @LoggedInUserId = :loggedInUserId, @BatchId = :batchId, @Quantity = :quantity, @Reason = :reason, @Source = :source");
    expect(paramsOf()).toEqual({ loggedInUserId: 12, batchId: 4, quantity: 30, reason: "Batch expired", source: "Cipla Ltd." });
    await api("post", "/returns").send({ batchId: 4, quantity: 1, reason: "Batch expired" });
    expect(paramsOf(1)).toEqual({ loggedInUserId: 12, batchId: 4, quantity: 1, reason: "Batch expired", source: null });
  });

  it("passes the procedures' errors through", async () => {
    query.mockResolvedValue([{ success: false, StatusCode: 409, message: "Return quantity exceeds batch stock." }]);
    const res = await api("post", "/returns").send({ batchId: 4, quantity: 999, reason: "Batch expired" });
    expect([res.status, res.body.message]).toEqual([409, "Return quantity exceeds batch stock."]);
    query.mockResolvedValue([{ success: false, StatusCode: 403, message: "An active Pharmacist, Admin, or SuperAdmin account is required." }]);
    expect((await api("get", "/batches")).status).toBe(403);
  });

  it("validates input and roles before calling the database", async () => {
    expect((await api("post", "/returns").send({ quantity: 5 })).status).toBe(422);
    expect((await api("post", "/returns").send({ batchId: 4, quantity: 0, reason: "x" })).status).toBe(422);
    expect((await api("post", "/returns").send({ batchId: 4, quantity: 5 })).status).toBe(422); // reason required
    expect((await api("post", "/returns").send({ batchId: 4, quantity: 5, reason: "" })).status).toBe(422);
    const badBucket = await api("get", "/batches?bucket=soon");
    expect([badBucket.status, badBucket.body.errors[0].message]).toEqual([422, "bucket must be one of: expired, 7, 30, 90, 90plus (or empty for all)."]);
    expect((await api("patch", "/returns/5/status").send({ notes: "x" })).status).toBe(422);
    expect((await api("patch", "/returns/abc/status").send({ status: "Dispatched" })).status).toBe(422);
    expect((await api("get", "/returns", patient)).status).toBe(403);
    expect((await request(app).get("/api/v1/pharmacy-expiry/batches")).status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });
});
