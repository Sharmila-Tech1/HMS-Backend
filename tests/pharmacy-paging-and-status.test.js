const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const pharmacist = `Bearer ${signToken({ sub: 14, roleName: "Pharmacist" })}`;
const api = (base, path, method = "get", body) =>
  request(app)[method](`/api/v1/${base}${path}`).set("Authorization", pharmacist).send(body);

describe("pharmacy paging, several statuses and medicine validation", () => {
  let query;
  beforeEach(() => { query = jest.spyOn(sequelize, "query").mockResolvedValue([]); });
  afterEach(() => jest.restoreAllMocks());

  it("stock alerts: pages after the counts, and meta.totalRows covers every alert", async () => {
    const alert = (medicineId, severity) => ({ StatusCode: 200, AlertType: "LOW_STOCK", Severity: severity, MedicineId: medicineId, Reviewed: false, AlertMessage: "x", Message: "m" });
    query.mockResolvedValue([alert(1, "Critical"), alert(2, "Warning"), alert(3, "Information")]);
    const res = await api("pharmacy-stock-alerts", "/?pageNumber=2&pageSize=2");
    expect(res.status).toBe(200);
    expect(res.body.data.map((a) => a.MedicineId)).toEqual([3]);
    expect(res.body.meta).toMatchObject({ total: 3, totalRows: 3, critical: 1, warning: 1, information: 1, pageNumber: 2, pageSize: 2, count: 1 });
  });

  it("stock alerts: no paging keys returns every alert", async () => {
    query.mockResolvedValue([{ StatusCode: 200, AlertType: "LOW_STOCK", Severity: "Warning", MedicineId: 1, Reviewed: false, AlertMessage: "x", Message: "m" }]);
    const res = await api("pharmacy-stock-alerts", "/");
    expect(res.body.data).toHaveLength(1);
    expect(res.body.meta.totalRows).toBe(1);
  });

  it("expiry batches: pageNumber/pageSize with meta.totalRows", async () => {
    query.mockResolvedValue([1, 2, 3, 4, 5].map((batchId) => ({ BatchId: batchId })));
    const res = await api("pharmacy-expiry", "/batches?bucket=all&pageNumber=3&pageSize=2");
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([{ BatchId: 5 }]);
    expect(res.body.meta).toMatchObject({ totalRows: 5, pageNumber: 3, pageSize: 2, count: 1 });
  });

  it("expiry returns: pageNumber/pageSize with meta.totalRows", async () => {
    query.mockResolvedValue([{ ReturnId: 1 }, { ReturnId: 2 }, { ReturnId: 3 }]);
    const res = await api("pharmacy-expiry", "/returns?pageNumber=1&pageSize=2");
    expect(res.body.data).toEqual([{ ReturnId: 1 }, { ReturnId: 2 }]);
    expect(res.body.meta).toMatchObject({ totalRows: 3, count: 2 });
  });

  it("purchase orders: status=Ordered,Approved keeps both, paged after filtering", async () => {
    const po = (PurchaseOrderId, Status) => ({ PurchaseOrderId, Status, SupplierId: 1, total_rows: 99, TotalOrders: 40 });
    query.mockResolvedValue([po(1, "Ordered"), po(2, "Received"), po(3, "Approved"), po(4, "Ordered")]);
    const res = await api("pharmacy-purchase-orders", "/?status=Ordered,Approved&pageSize=2&pageNumber=1");
    expect(res.status).toBe(200);
    expect(res.body.data.map((r) => r.PurchaseOrderId)).toEqual([1, 3]);
    expect(res.body.data[0]).not.toHaveProperty("total_rows");
    expect(res.body.meta).toMatchObject({ totalRows: 3, totalOrders: 40, count: 2 });
    expect(query.mock.calls[0][1].replacements.status).toBeNull();
  });

  it("purchase orders: an unknown status in a list is rejected", async () => {
    const res = await api("pharmacy-purchase-orders", "/?status=Ordered,Bogus");
    expect(res.status).toBe(422);
    expect(query).not.toHaveBeenCalled();
  });

  it("medicine update: storageLocation cannot be blanked", async () => {
    const res = await api("pharmacy-inventory", "/medicines/1", "put", { storageLocation: "   " });
    expect(res.status).toBe(422);
    expect(query).not.toHaveBeenCalled();
  });
});