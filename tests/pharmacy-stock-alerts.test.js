const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const pharmacist = `Bearer ${signToken({ sub: 12, roleName: "Pharmacist" })}`;
const patient = `Bearer ${signToken({ sub: 40, roleName: "Patient" })}`;
const api = (method, path, token = pharmacist) => request(app)[method](`/api/v1/pharmacy-stock-alerts${path}`).set("Authorization", token);
const thrown = (number, message) => Object.assign(new Error(message), { original: { number, message } });
const MSG = "Stock alerts retrieved successfully.";

describe("pharmacy stock alerts", () => {
  let query;
  beforeEach(() => { query = jest.spyOn(sequelize, "query").mockResolvedValue([]); });
  afterEach(() => jest.restoreAllMocks());
  const sqlOf = (i = 0) => query.mock.calls[i][0].replace(/\s+/g, " ");
  const paramsOf = (i = 0) => query.mock.calls[i][1].replacements;

  it("lists alerts with group counts; Message/StatusCode dropped from rows", async () => {
    query.mockResolvedValue([
      { StatusCode: 200, AlertType: "OUT_OF_STOCK", Severity: "Critical", MedicineId: 3, CanCreatePO: true, Reviewed: false, AlertMessage: "Out of stock.", Message: MSG },
      { StatusCode: 200, AlertType: "LOW_STOCK", Severity: "Warning", MedicineId: 5, CanCreatePO: true, Reviewed: true, AlertMessage: "Low stock.", Message: MSG },
      { StatusCode: 200, AlertType: "PURCHASE_ORDER", Severity: "Information", PurchaseOrderId: 2, CanCreatePO: false, Reviewed: false, AlertMessage: "PO-1002 is Ordered.", Message: MSG },
    ]);
    const res = await api("get", "/");
    expect(res.status).toBe(200);
    expect(res.body.meta).toMatchObject({ total: 3, totalRows: 3, critical: 1, warning: 1, information: 1, reviewed: 1 });
    expect(res.body.message).toBe("3 active alert(s).");
    expect(res.body.data[0]).toEqual({ AlertType: "OUT_OF_STOCK", Severity: "Critical", MedicineId: 3, CanCreatePO: true, Reviewed: false, AlertMessage: "Out of stock." });
    expect(sqlOf()).toContain("EXEC dbo.sp_GetStockAlerts @LoggedInUserId = :loggedInUserId, @AlertType = :type, @Search = :search, @DaysToExpiry = :daysToExpiry");
    expect(paramsOf()).toEqual({ loggedInUserId: 12, type: "ALL", search: null, daysToExpiry: 30 });
  });

  it("passes filters (any case, blanks = defaults)", async () => {
    await api("get", "/?type=low_stock&search=para&daysToExpiry=60");
    expect(paramsOf()).toEqual({ loggedInUserId: 12, type: "LOW_STOCK", search: "para", daysToExpiry: 60 });
    await api("get", "/?type=&search=&daysToExpiry=");
    expect(paramsOf(1)).toEqual({ loggedInUserId: 12, type: "ALL", search: null, daysToExpiry: 30 });
    await api("get", "/?type=expiring");
    expect(paramsOf(2).type).toBe("EXPIRING");
  });

  it("marks a medicine alert reviewed and undoes it", async () => {
    query.mockResolvedValue([{ StatusCode: 200, Status: true, ReviewStatus: "Reviewed", RowsAffected: 1, AlertType: "LOW_STOCK", MedicineId: 5, PurchaseOrderId: null, Message: "Stock alert marked as reviewed." }]);
    const res = await api("put", "/review").send({ alertType: "low_stock", medicineId: 5, reviewed: true });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ message: "Stock alert marked as reviewed.", data: { ReviewStatus: "Reviewed", MedicineId: 5 } });
    expect(sqlOf()).toContain("EXEC dbo.sp_SetStockAlertReview @LoggedInUserId = :loggedInUserId, @AlertType = :alertType, @MedicineId = :medicineId, @PurchaseOrderId = :purchaseOrderId, @Reviewed = :reviewed");
    expect(paramsOf()).toEqual({ loggedInUserId: 12, alertType: "LOW_STOCK", medicineId: 5, purchaseOrderId: null, reviewed: 1 });

    query.mockResolvedValue([{ StatusCode: 200, Message: "Stock alert is already unreviewed." }]);
    const undo = await api("put", "/review").send({ alertType: "PURCHASE_ORDER", purchaseOrderId: 2, reviewed: false });
    expect([undo.status, undo.body.message]).toEqual([200, "Stock alert is already unreviewed."]);
    expect(paramsOf(1)).toEqual({ loggedInUserId: 12, alertType: "PURCHASE_ORDER", medicineId: null, purchaseOrderId: 2, reviewed: 0 });
  });

  it("maps the procedures' errors", async () => {
    query.mockResolvedValue([{ StatusCode: 400, Message: "DaysToExpiry must be between 0 and 3650." }]);
    expect((await api("get", "/")).status).toBe(400);
    for (const [number, status] of [[51010, 404], [56010, 403], [56104, 400], [56102, 400]]) {
      query.mockRejectedValueOnce(thrown(number, `error ${number}`));
      const res = await api("put", "/review").send({ alertType: "EXPIRED", medicineId: 999, reviewed: true });
      expect([res.status, res.body.message]).toEqual([status, `error ${number}`]);
    }
  });

  it("validates input and roles before calling the database", async () => {
    expect((await api("get", "/?type=URGENT")).status).toBe(422);
    expect((await api("get", "/?daysToExpiry=5000")).status).toBe(422);
    const send = (body) => api("put", "/review").send(body);
    expect((await send({ alertType: "LOW_STOCK", reviewed: true })).status).toBe(422); // medicineId missing
    expect((await send({ alertType: "LOW_STOCK", medicineId: 5, purchaseOrderId: 2, reviewed: true })).status).toBe(422);
    expect((await send({ alertType: "PURCHASE_ORDER", medicineId: 5, reviewed: true })).status).toBe(422);
    expect((await send({ alertType: "PURCHASE_ORDER", purchaseOrderId: 2 })).status).toBe(422); // reviewed missing
    expect((await send({ alertType: "ALL", medicineId: 5, reviewed: true })).status).toBe(422);
    expect((await api("get", "/", patient)).status).toBe(403);
    expect((await request(app).get("/api/v1/pharmacy-stock-alerts")).status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });
});