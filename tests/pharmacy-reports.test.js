const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const pharmacist = `Bearer ${signToken({ sub: 14, roleName: "Pharmacist" })}`;
const patient = `Bearer ${signToken({ sub: 40, roleName: "Patient" })}`;
const api = (path, token = pharmacist) => request(app).get(`/api/v1/pharmacy-reports${path}`).set("Authorization", token);
const thrown = (number, message) => Object.assign(new Error(message), { original: { number, message } });
const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const daysBefore = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10);

describe("pharmacy reports", () => {
  let query;
  beforeEach(() => { query = jest.spyOn(sequelize, "query").mockResolvedValue([]); });
  afterEach(() => jest.restoreAllMocks());
  const sqlOf = (i = 0) => query.mock.calls[i][0].replace(/\s+/g, " ");
  const paramsOf = (i = 0) => query.mock.calls[i][1].replacements;

  it("summary: one row, exact dates passed through", async () => {
    query.mockResolvedValue([{ PrescriptionsReceived: 12, PrescriptionsDispensed: 9, PurchaseSpending: 4500.5 }]);
    const res = await api("/summary?fromDate=2026-12-01&toDate=2026-12-11");
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ PrescriptionsReceived: 12, PrescriptionsDispensed: 9, PurchaseSpending: 4500.5 });
    expect(res.body.meta).toEqual({ fromDate: "2026-12-01", toDate: "2026-12-11" });
    expect(sqlOf()).toContain("EXEC dbo.sp_GetPharmacyReportSummary @LoggedInUserId = :loggedInUserId, @FromDate = :fromDate, @ToDate = :toDate");
    expect(paramsOf()).toEqual({ loggedInUserId: 14, fromDate: "2026-12-01", toDate: "2026-12-11" });
  });

  it("dispensing trend: ?days=7 means the last 7 days ending today (IST)", async () => {
    query.mockResolvedValue([{ Day: "2026-12-05", ReceivedCount: 2, DispensedCount: 1 }]);
    const res = await api("/dispensing-trend?days=7");
    expect(res.status).toBe(200);
    const today = istToday();
    expect(paramsOf()).toEqual({ loggedInUserId: 14, fromDate: daysBefore(today, 6), toDate: today });
    expect(sqlOf()).toContain("EXEC dbo.sp_GetPharmacyDispensingTrend");
    await api("/dispensing-trend?toDate=2026-12-11&days=30");
    expect(paramsOf(1)).toMatchObject({ fromDate: "2026-11-12", toDate: "2026-12-11" });
  });

  it("purchase spending: months default 6", async () => {
    query.mockResolvedValue([{ MonthStart: "2026-12-01", Amount: 0 }]);
    await api("/purchase-spending");
    expect(paramsOf()).toEqual({ loggedInUserId: 14, months: 6 });
    expect(sqlOf()).toContain("EXEC dbo.sp_GetPurchaseSpendingByMonth @LoggedInUserId = :loggedInUserId, @Months = :months");
  });

  it("top medicines and stock movements", async () => {
    await api("/top-medicines?fromDate=2026-12-01&toDate=2026-12-11");
    expect(paramsOf()).toEqual({ loggedInUserId: 14, fromDate: "2026-12-01", toDate: "2026-12-11", top: 6 });
    query.mockResolvedValue([{ StockReceived: 100, StockDispensed: 40, StockReturned: 0, ReturnedToSupplier: 5, StockWrittenOff: 2 }]);
    const res = await api("/stock-movements?fromDate=2026-12-01&toDate=2026-12-11");
    expect(res.body.data).toMatchObject({ StockReceived: 100, StockWrittenOff: 2 });
    expect(sqlOf(1)).toContain("EXEC dbo.sp_GetStockMovementReport");
    expect((await api("/stock-movement?days=30")).status).toBe(200); // singular spelling works too
  });

  it("maps the procedures' errors", async () => {
    for (const [number, status] of [[56010, 403], [56011, 400]]) {
      query.mockRejectedValueOnce(thrown(number, `error ${number}`));
      const res = await api("/summary");
      expect([res.status, res.body.message]).toEqual([status, `error ${number}`]);
    }
  });

  it("validates before calling the database", async () => {
    expect((await api("/summary?fromDate=2026-12-11&toDate=2026-12-01")).status).toBe(422);
    expect((await api("/summary?fromDate=2025-01-01&toDate=2026-12-11")).status).toBe(422);
    expect((await api("/summary?fromDate=2026-13-45")).status).toBe(422);
    expect((await api("/purchase-spending?months=13")).status).toBe(422);
    expect((await api("/top-medicines?top=0")).status).toBe(422);
    expect((await api("/summary", patient)).status).toBe(403);
    expect((await request(app).get("/api/v1/pharmacy-reports/summary")).status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });
});
