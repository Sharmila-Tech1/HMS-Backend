const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const pharmacist = `Bearer ${signToken({ sub: 6, roleName: "Pharmacist" })}`;
const patient = `Bearer ${signToken({ sub: 4, roleName: "Patient" })}`;
const call = (method, path, body, who = pharmacist) => request(app)[method](`/api/v1${path}`).set("Authorization", who).send(body);
const fields = (res) => res.body.errors.map((e) => e.field);

describe("Pharmacist validations", () => {
  beforeEach(() => jest.spyOn(sequelize, "query").mockResolvedValue([{ MedicineId: 1, Message: "Done." }]));
  afterEach(() => jest.restoreAllMocks());

  const future = "2099-12-31";
  const medicine = { categoryId: 1, medicineName: "Telmisartan + Amlodipine", strength: "40mg/5mg", unit: "Strip", openingStock: 10, batchNumber: "B1", expiryDate: future,
    supplierId: 2, storageLocation: "Shelf A", reorderLevel: 5, purchasePrice: 20, sellingPrice: 30 };

  it("a normal medicine goes through, and only pharmacy staff may use the routes", async () => {
    expect((await call("post", "/pharmacy-inventory/medicines", medicine)).status).toBe(201);
    expect((await call("post", "/pharmacy-inventory/medicines", medicine, patient)).status).toBe(403);
    expect((await request(app).get("/api/v1/pharmacy-inventory/summary")).status).toBe(401);
  });

  it.each([
    [{ medicineName: "<script>x</script>" }, "medicineName"],
    [{ medicineName: "" }, "medicineName"],
    [{ expiryDate: "2020-01-01" }, "expiryDate"],
    [{ expiryDate: "2026-13-45" }, "expiryDate"],
    [{ expiryDate: undefined }, "expiryDate"],
    [{ batchNumber: undefined }, "batchNumber"],
    [{ purchasePrice: 0 }, "purchasePrice"],
    [{ sellingPrice: 10000001 }, "sellingPrice"],
    [{ sellingPrice: 10 }, ""],
    [{ openingStock: -1 }, "openingStock"],
    [{ openingStock: 5000000 }, "openingStock"],
    [{ reorderLevel: 1.5 }, "reorderLevel"],
    [{ categoryId: 0 }, "categoryId"],
    [{ supplierId: undefined }, "supplierId"],
    [{ dispensingRule: "Box" }, "dispensingRule"],
    [{ dispensingRule: "Pack" }, "packSize"],
  ])("medicine %j is refused", async (change, field) => {
    const res = await call("post", "/pharmacy-inventory/medicines", { ...medicine, ...change });
    expect(res.status).toBe(422);
    expect(fields(res)).toContain(field);
  });

  it("medicine edit needs a real change", async () => {
    expect((await call("put", "/pharmacy-inventory/medicines/3", {})).status).toBe(422);
    expect((await call("put", "/pharmacy-inventory/medicines/3", { dispensingRule: "Pack" })).status).toBe(422);
    expect((await call("put", "/pharmacy-inventory/medicines/3", { purchasePrice: 50, sellingPrice: 40 })).status).toBe(422);
    expect((await call("put", "/pharmacy-inventory/medicines/3", { sellingPrice: 45 })).status).toBe(200);
    expect((await call("put", "/pharmacy-inventory/medicines/0", { sellingPrice: 45 })).status).toBe(422);
  });

  it("stock adjustment, lists and movement dates are checked", async () => {
    const adj = { batchId: 1, adjustmentType: "Damaged", quantity: 2, reason: "Broken in transit" };
    expect((await call("post", "/pharmacy-inventory/medicines/3/adjust-stock", adj)).status).toBe(200);
    expect((await call("post", "/pharmacy-inventory/medicines/3/adjust-stock", { ...adj, quantity: 0 })).status).toBe(422);
    expect((await call("post", "/pharmacy-inventory/medicines/3/adjust-stock", { ...adj, quantity: -2 })).status).toBe(422);
    expect((await call("post", "/pharmacy-inventory/medicines/3/adjust-stock", { ...adj, reason: undefined })).status).toBe(422);
    expect((await call("post", "/pharmacy-inventory/medicines/3/adjust-stock", { ...adj, adjustmentType: "Stolen" })).status).toBe(422);
    expect((await call("post", "/pharmacy-inventory/medicines/3/adjust-stock", { ...adj, quantity: 9999999 })).status).toBe(422);
    expect((await call("get", "/pharmacy-inventory/stock-movements?fromDate=2026-12-10&toDate=2026-12-01")).status).toBe(422);
    expect((await call("get", "/pharmacy-inventory/stock-movements?fromDate=2026-02-30")).status).toBe(422);
    expect((await call("get", "/pharmacy-inventory/medicines?status=Fine")).status).toBe(422);
    expect((await call("get", "/pharmacy-inventory/medicines?sortBy=colour")).status).toBe(422);
    expect((await call("get", "/pharmacy-inventory/batches?expiryWithinDays=99999")).status).toBe(422);
  });

  it("new category, supplier and dosage form are checked", async () => {
    expect((await call("post", "/pharmacy-inventory/categories", { categoryName: "<b>x</b>" })).status).toBe(422);
    expect((await call("post", "/pharmacy-inventory/dosage-forms", { dosageForm: "Spray 2" })).status).toBe(422);
    const supplier = { supplierName: "MedCo", phone: "+91 98765 43210" };
    expect((await call("post", "/pharmacy-inventory/suppliers", supplier)).status).toBe(201);
    expect((await call("post", "/pharmacy-inventory/suppliers", { ...supplier, phone: "-------" })).status).toBe(422);
    expect((await call("post", "/pharmacy-inventory/suppliers", { ...supplier, phone: "12345" })).status).toBe(422);
    expect((await call("post", "/pharmacy-inventory/suppliers", { ...supplier, email: "nope" })).status).toBe(422);
  });

  it("purchase orders check dates, items, receiving and status", async () => {
    const po = { supplierId: 2, expectedDelivery: "2099-01-10", items: [{ medicineId: 1, quantity: 10, unitCost: 5 }] };
    expect((await call("post", "/pharmacy-purchase-orders", po)).status).toBe(201);
    expect((await call("post", "/pharmacy-purchase-orders", { ...po, expectedDelivery: "2020-01-01" })).status).toBe(422);
    expect((await call("post", "/pharmacy-purchase-orders", { ...po, expectedDelivery: "2026-02-30" })).status).toBe(422);
    expect((await call("post", "/pharmacy-purchase-orders", { ...po, items: [] })).status).toBe(422);
    expect((await call("post", "/pharmacy-purchase-orders", { ...po, items: [po.items[0], po.items[0]] })).status).toBe(422);
    expect((await call("post", "/pharmacy-purchase-orders", { ...po, items: [{ medicineId: 1, quantity: 0, unitCost: 5 }] })).status).toBe(422);
    expect((await call("post", "/pharmacy-purchase-orders", { ...po, items: [{ medicineId: 1, quantity: 1, unitCost: 0 }] })).status).toBe(422);
    expect((await call("post", "/pharmacy-purchase-orders", { ...po, priority: "Whenever" })).status).toBe(422);
    const many = Array.from({ length: 101 }, (_, i) => ({ medicineId: i + 1, quantity: 1, unitCost: 1 }));
    expect((await call("post", "/pharmacy-purchase-orders", { ...po, items: many })).status).toBe(422);
    expect((await call("patch", "/pharmacy-purchase-orders/4/status", { status: "Received" })).status).toBe(422);
    expect((await call("patch", "/pharmacy-purchase-orders/0/status", { status: "Approved" })).status).toBe(422);

    const line = { purchaseOrderItemId: 7, quantity: 5, batchNumber: "B9", expiryDate: "2099-01-01", purchasePrice: 4 };
    expect((await call("post", "/pharmacy-purchase-orders/4/receive", { lines: [line] })).status).toBe(200);
    expect((await call("post", "/pharmacy-purchase-orders/4/receive", { lines: [{ ...line, expiryDate: "2020-01-01" }] })).status).toBe(422);
    expect((await call("post", "/pharmacy-purchase-orders/4/receive", { lines: [{ ...line, batchNumber: undefined }] })).status).toBe(422);
    expect((await call("post", "/pharmacy-purchase-orders/4/receive", { lines: [{ purchaseOrderItemId: 7, quantity: 0 }] })).status).toBe(422);
    expect((await call("post", "/pharmacy-purchase-orders/4/receive", { lines: [line, line] })).status).toBe(422);
    expect((await call("post", "/pharmacy-purchase-orders/4/receive", { lines: [] })).status).toBe(422);
  });

  it("expiry returns and stock alerts are checked", async () => {
    const ret = { batchId: 3, quantity: 4, reason: "Expired stock" };
    expect((await call("post", "/pharmacy-expiry/returns", ret)).status).toBe(201);
    expect((await call("post", "/pharmacy-expiry/returns", { ...ret, quantity: 0 })).status).toBe(422);
    expect((await call("post", "/pharmacy-expiry/returns", { ...ret, quantity: 5000000 })).status).toBe(422);
    expect((await call("post", "/pharmacy-expiry/returns", { ...ret, reason: "" })).status).toBe(422);
    expect((await call("post", "/pharmacy-expiry/returns", { ...ret, reason: "<x>" })).status).toBe(422);
    expect((await call("get", "/pharmacy-expiry/batches?bucket=tomorrow")).status).toBe(422);
    expect((await call("get", "/pharmacy-stock-alerts?type=BROKEN")).status).toBe(422);
    expect((await call("get", "/pharmacy-stock-alerts?daysToExpiry=99999")).status).toBe(422);
    expect((await call("put", "/pharmacy-stock-alerts/review", { alertType: "LOW_STOCK", reviewed: true })).status).toBe(422);
    expect((await call("put", "/pharmacy-stock-alerts/review", { alertType: "PURCHASE_ORDER", reviewed: true, medicineId: 1 })).status).toBe(422);
  });
});
