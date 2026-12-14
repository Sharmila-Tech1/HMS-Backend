const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const pharmacist = `Bearer ${signToken({ sub: 14, roleName: "Pharmacist" })}`;
const patient = `Bearer ${signToken({ sub: 40, roleName: "Patient" })}`;
const api = (path, token = pharmacist) => request(app).get(`/api/v1/pharmacy-activity${path}`).set("Authorization", token);
const thrown = (number, message) => Object.assign(new Error(message), { original: { number, message } });
const entry = (ActivityId, extra = {}) => ({ ActivityId, ActivityType: "dispensed", Category: "Dispensing", Message: "m", PerformedBy: "Staff", Timestamp: "2026-12-11T09:00:00.000Z", ...extra });

describe("pharmacy activity log", () => {
  let query;
  beforeEach(() => { query = jest.spyOn(sequelize, "query").mockResolvedValue([]); });
  afterEach(() => jest.restoreAllMocks());
  const sqlOf = (i = 0) => query.mock.calls[i][0].replace(/\s+/g, " ");
  const paramsOf = (i = 0) => query.mock.calls[i][1].replacements;

  it("defaults: page 1 of 50, no filters", async () => {
    await api("/");
    expect(sqlOf()).toContain("EXEC dbo.sp_Pharmacy_GetActivityLog @LoggedInUserId = :loggedInUserId, @Search = :search, @Category = :category, @FromDate = :fromDate, @ToDate = :toDate, @PageNumber = :pageNumber, @PageSize = :pageSize");
    expect(paramsOf()).toEqual({ loggedInUserId: 14, search: null, category: null, fromDate: null, toDate: null, pageNumber: 1, pageSize: 50 });
  });

  it("passes filters; category All = all", async () => {
    await api("/?search=PO-1041&category=Purchase&fromDate=2026-12-01&toDate=2026-12-11&pageNumber=2&pageSize=10");
    expect(paramsOf()).toEqual({ loggedInUserId: 14, search: "PO-1041", category: "Purchase", fromDate: "2026-12-01", toDate: "2026-12-11", pageNumber: 2, pageSize: 10 });
    await api("/?category=All&search=&pageSize=0");
    expect(paramsOf(1)).toMatchObject({ category: null, search: null, pageSize: 0 });
  });

  it("moves TotalRows from each row into meta", async () => {
    query.mockResolvedValue([entry(9, { TotalRows: 120 }), entry(8, { TotalRows: 120 })]);
    const res = await api("/?pageSize=2");
    expect(res.status).toBe(200);
    expect(res.body.data[0]).not.toHaveProperty("TotalRows");
    expect(res.body.meta).toEqual({ pageNumber: 1, pageSize: 2, count: 2, totalRows: 120 });
  });

  it("takes the count from a separate count row too", async () => {
    query.mockResolvedValue([entry(9), entry(8), { TotalRows: 57 }]);
    const res = await api("/");
    expect(res.body.data).toHaveLength(2);
    expect(res.body.meta.totalRows).toBe(57);
  });

  it("maps the procedure's errors and validates first", async () => {
    for (const [number, status] of [[56010, 403], [56011, 400]]) {
      query.mockRejectedValueOnce(thrown(number, `error ${number}`));
      expect((await api("/")).status).toBe(status);
    }
    query.mockClear();
    expect((await api("/?fromDate=2026-12-11&toDate=2026-12-01")).status).toBe(422);
    expect((await api("/?fromDate=2026-13-45")).status).toBe(422);
    expect((await api("/?pageNumber=0")).status).toBe(422);
    expect((await api("/", patient)).status).toBe(403);
    expect((await request(app).get("/api/v1/pharmacy-activity")).status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });
});
