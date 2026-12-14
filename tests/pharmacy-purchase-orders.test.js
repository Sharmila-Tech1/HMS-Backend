const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const pharmacist = `Bearer ${signToken({ sub: 14, roleName: "Pharmacist" })}`;
const patient = `Bearer ${signToken({ sub: 40, roleName: "Patient" })}`;
const api = (method, path, token = pharmacist) => request(app)[method](`/api/v1/pharmacy-purchase-orders${path}`).set("Authorization", token);

// A date 30 days out, worked out at run time: the procedure and the API both reject a past
// expected-delivery date, so a hard-coded one makes this test fail once that day passes.
const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const expectedDelivery = inDays(30);
const newPo = { supplierId: 1, expectedDelivery, priority: "Urgent", notes: "Monthly restock", items: [{ medicineId: 1, quantity: 10, unitCost: 14 }, { medicineId: 2, quantity: 50, unitCost: 5.5 }] };
const lines = [
  { purchaseOrderItemId: 7, quantity: 200, batchNumber: "AMX-2601", expiryDate: "2027-12-31", purchasePrice: 32 },
  { purchaseOrderItemId: 8, quantity: 0 }, // not arrived
];

describe("pharmacy purchase orders", () => {
  let query;
  beforeEach(() => {
    query = jest.spyOn(sequelize, "query").mockResolvedValue([{ success: true, StatusCode: 200, message: "Done." }]);
  });
  afterEach(() => jest.restoreAllMocks());

  const sqlOf = (i = 0) => query.mock.calls[i][0].replace(/\s+/g, " ");
  const paramsOf = (i = 0) => query.mock.calls[i][1].replacements;

  it("lists purchase orders with filters, paging and supplier; counts move to meta", async () => {
    const row = (o) => ({ SupplierId: 2, SupplierName: "Cipla", ItemCount: 1, TotalAmount: 140, total_rows: 7, TotalOrders: 23, ...o });
    query.mockResolvedValue([
      row({ PurchaseOrderId: 2, PoNumber: "PO-1002", Status: "Ordered" }),
      row({ PurchaseOrderId: 1, PoNumber: "PO-1001", Status: "Partially Received", ItemCount: 2, TotalAmount: 420 }),
    ]);
    const res = await api("get", "/?search=PO-10&status=Ordered&receivableOnly=true&supplierId=2&pageNumber=2&pageSize=10");
    expect(res.status).toBe(200);
    expect(res.body.meta).toEqual({ pageNumber: 2, pageSize: 10, count: 2, totalRows: 7, totalOrders: 23 });
    expect(res.body.message).toBe("7 purchase order(s) found.");
    expect(res.body.data[0]).toEqual({ PurchaseOrderId: 2, PoNumber: "PO-1002", Status: "Ordered", SupplierId: 2, SupplierName: "Cipla", ItemCount: 1, TotalAmount: 140 });
    expect(sqlOf()).toContain("EXEC dbo.sp_GetPurchaseOrders @LoggedInUserId = :loggedInUserId, @Search = :search, @Status = :status, @ReceivableOnly = :receivableOnly, @SupplierId = :supplierId, @PageNumber = :pageNumber, @PageSize = :pageSize");
    expect(paramsOf()).toEqual({ loggedInUserId: 14, search: "PO-10", status: "Ordered", receivableOnly: 1, supplierId: 2, pageNumber: 2, pageSize: 10 });

    query.mockResolvedValue([]);
    const blank = await api("get", "/?search=&status=&receivableOnly=&supplierId=&pageNumber=&pageSize=");
    expect(blank.body.meta).toEqual({ pageNumber: 1, pageSize: 0, count: 0, totalRows: 0, totalOrders: null });
    expect(paramsOf(1)).toEqual({ loggedInUserId: 14, search: null, status: null, receivableOnly: 0, supplierId: null, pageNumber: 1, pageSize: 0 });

    // Goods Received asks for the whole receivable queue and sends no pageSize: it must not be capped.
    await api("get", "/?receivableOnly=true");
    expect(paramsOf(2)).toMatchObject({ receivableOnly: 1, pageSize: 0 });
  });

  it("splits sp_GetPurchaseOrderById into header + items", async () => {
    query.mockResolvedValue([
      { PurchaseOrderId: 1, PoNumber: "PO-1001", SupplierId: 1, SupplierName: "Cipla", Status: "Ordered", Priority: "Normal", TotalAmount: 420 },
      { PurchaseOrderItemId: 7, MedicineId: 1, MedicineName: "Augmentin", OrderedQty: 20, ReceivedQty: 5, DueQty: 15, UnitCost: 14, Subtotal: 280 },
      { PurchaseOrderItemId: 8, MedicineId: 2, MedicineName: "Pan 40", OrderedQty: 10, ReceivedQty: 0, DueQty: 10, UnitCost: 14, Subtotal: 140 },
    ]);
    const res = await api("get", "/1");
    expect(res.body.data).toMatchObject({ PoNumber: "PO-1001", Status: "Ordered", items: [{ PurchaseOrderItemId: 7, DueQty: 15 }, { PurchaseOrderItemId: 8 }] });
    expect(res.body.data.items).toHaveLength(2);
    expect(paramsOf()).toEqual({ loggedInUserId: 14, purchaseOrderId: 1 });

    query.mockResolvedValue([{ success: false, StatusCode: 404, message: "Purchase order not found." }]);
    const missing = await api("get", "/999");
    expect([missing.status, missing.body.message]).toEqual([404, "Purchase order not found."]);
  });

  it("creates a PO, sending @Items as PascalCase JSON", async () => {
    query.mockResolvedValue([{ success: true, StatusCode: 201, message: "Purchase order PO-1003 created.", PurchaseOrderId: 3, PoNumber: "PO-1003" }]);
    const res = await api("post", "/").send(newPo);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ message: "Purchase order PO-1003 created.", data: { PurchaseOrderId: 3, PoNumber: "PO-1003" } });
    expect(sqlOf()).toContain("EXEC dbo.sp_CreatePurchaseOrder @LoggedInUserId = :loggedInUserId, @SupplierId = :supplierId, @ExpectedDelivery = :expectedDelivery, @Priority = :priority, @Notes = :notes, @Items = :items");
    const p = paramsOf();
    expect(JSON.parse(p.items)).toEqual([{ MedicineId: 1, Quantity: 10, UnitCost: 14 }, { MedicineId: 2, Quantity: 50, UnitCost: 5.5 }]);
    expect(p).toMatchObject({ loggedInUserId: 14, supplierId: 1, expectedDelivery, priority: "Urgent", notes: "Monthly restock" });

    const { priority, notes, expectedDelivery: _drop, ...minimal } = newPo;
    await api("post", "/").send(minimal); // expected delivery is optional now that the procedure allows NULL
    expect(paramsOf(1)).toMatchObject({ priority: "Normal", notes: null, expectedDelivery: null });
  });

  it("changes status and receives goods (Lines as PascalCase JSON)", async () => {
    await api("patch", "/2/status").send({ status: "Approved" });
    expect(sqlOf()).toContain("EXEC dbo.sp_UpdatePurchaseOrderStatus @LoggedInUserId = :loggedInUserId, @PurchaseOrderId = :purchaseOrderId, @NewStatus = :newStatus");
    expect(paramsOf()).toEqual({ loggedInUserId: 14, purchaseOrderId: 2, newStatus: "Approved" });

    query.mockResolvedValue([{ success: true, StatusCode: 200, message: "Goods received against PO-1001 - 1 item added to stock", NewStatus: "Partially Received" }]);
    const res = await api("post", "/1/receive").send({ lines });
    expect(res.status).toBe(200);
    expect(res.body.data.NewStatus).toBe("Partially Received");
    expect(sqlOf(1)).toContain("EXEC dbo.sp_ReceiveGoods @LoggedInUserId = :loggedInUserId, @PurchaseOrderId = :purchaseOrderId, @Lines = :lines");
    expect(JSON.parse(paramsOf(1).lines)).toEqual([
      { PurchaseOrderItemId: 7, Quantity: 200, BatchNumber: "AMX-2601", ExpiryDate: "2027-12-31", PurchasePrice: 32 },
      { PurchaseOrderItemId: 8, Quantity: 0 },
    ]);
  });

  it("passes the procedures' error rows through", async () => {
    query.mockResolvedValue([{ success: false, StatusCode: 409, message: "Cannot change status from Ordered to Approved." }]);
    const res = await api("patch", "/2/status").send({ status: "Approved" });
    expect([res.status, res.body.message]).toEqual([409, "Cannot change status from Ordered to Approved."]);
    query.mockResolvedValue([{ success: false, StatusCode: 409, message: "One or more batch numbers already exist." }]);
    expect((await api("post", "/1/receive").send({ lines })).status).toBe(409);
  });

  it("calls the medicine picker and recent receipts", async () => {
    query.mockResolvedValue([{ MedicineId: 1, MedicineName: "Augmentin", SuggestedQty: 20 }]);
    expect((await api("get", "/medicines")).body.data).toEqual([{ MedicineId: 1, MedicineName: "Augmentin", SuggestedQty: 20 }]);
    expect(paramsOf()).toEqual({ loggedInUserId: 14 });
    await api("get", "/recent-receipts");
    expect(sqlOf(1)).toContain("EXEC dbo.sp_GetRecentReceipts @LoggedInUserId = :loggedInUserId, @Top = :top");
    expect(paramsOf(1)).toEqual({ loggedInUserId: 14, top: 8 });
  });

  it("validates input and roles before calling the database", async () => {
    const post = (body) => api("post", "/").send(body);
    expect((await post({ ...newPo, expectedDelivery: "05/11/2026" })).status).toBe(422); // wrong format
    expect((await post({ ...newPo, expectedDelivery: inDays(-1) })).status).toBe(422);   // in the past
    expect((await post({ ...newPo, items: [] })).status).toBe(422);
    expect((await post({ ...newPo, priority: "High" })).status).toBe(422);
    expect((await post({ ...newPo, items: [{ medicineId: 1, quantity: 0, unitCost: 5 }] })).status).toBe(422);
    expect((await post({ ...newPo, items: [{ medicineId: 1, quantity: 1, unitCost: 0 }] })).status).toBe(422);
    const dup = await post({ ...newPo, items: [{ medicineId: 1, quantity: 1, unitCost: 5 }, { medicineId: 1, quantity: 2, unitCost: 5 }] });
    expect([dup.status, dup.body.errors[0].message]).toEqual([422, "A medicine can appear only once per purchase order."]);
    expect((await api("patch", "/2/status").send({ status: "Received" })).status).toBe(422);
    expect((await api("get", "/?supplierId=abc")).status).toBe(422);
    expect((await api("get", "/?pageNumber=0")).status).toBe(422);
    const recv = (l) => api("post", "/1/receive").send({ lines: [l] });
    expect((await recv({ purchaseOrderItemId: 7, quantity: 5 })).status).toBe(422); // arrived line needs batch/expiry/price
    expect((await recv({ purchaseOrderItemId: 7, quantity: 5, batchNumber: "B1", expiryDate: "2027-01-01", purchasePrice: 0 })).status).toBe(422);
    expect((await recv({ purchaseOrderItemId: 7, quantity: -1 })).status).toBe(422);
    expect((await api("get", "/?status=Draft")).status).toBe(422);
    expect((await api("get", "/abc")).status).toBe(422);
    expect((await api("get", "/recent-receipts?top=500")).status).toBe(422);
    expect((await api("get", "/", patient)).status).toBe(403);
    expect((await request(app).get("/api/v1/pharmacy-purchase-orders")).status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });
});
