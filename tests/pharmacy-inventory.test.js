const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const pharmacist = `Bearer ${signToken({ sub: 12, roleName: "Pharmacist" })}`;
const admin = `Bearer ${signToken({ sub: 5, roleName: "Admin" })}`;
const patient = `Bearer ${signToken({ sub: 40, roleName: "Patient" })}`;
const thrown = (number, message) => Object.assign(new Error(message), { original: { number, message } });
const api = (method, path, token = pharmacist) => request(app)[method](`/api/v1/pharmacy-inventory${path}`).set("Authorization", token);

const newMedicine = {
  categoryId: 3, medicineName: "Montelukast", strength: "10mg", unit: "Tablet", openingStock: 100,
  batchNumber: "MTK-2601", expiryDate: "2027-12-31", supplierId: 2, storageLocation: "Rack D3",
  reorderLevel: 20, purchasePrice: 4.5, sellingPrice: 6,
};

describe("pharmacy inventory", () => {
  let query;
  beforeEach(() => {
    query = jest.spyOn(sequelize, "query").mockResolvedValue([{ StatusCode: 200, success: true, message: "Done.", id: 9 }]);
  });
  afterEach(() => jest.restoreAllMocks());

  const sqlOf = (i = 0) => query.mock.calls[i][0].replace(/\s+/g, " ");
  const paramsOf = (i = 0) => query.mock.calls[i][1].replacements;

  it.each([
    ["get", "/categories", undefined, "sp_GetMedicineCategories @LoggedInUserId = :loggedInUserId, @IncludeInactive = :includeInactive", { loggedInUserId: 12, includeInactive: 0 }],
    ["get", "/categories?includeInactive=true", undefined, "sp_GetMedicineCategories", { loggedInUserId: 12, includeInactive: 1 }],
    ["get", "/suppliers?search=cip&status=inactive", undefined, "sp_GetSuppliers @LoggedInUserId = :loggedInUserId, @Search = :search, @Status = :status", { loggedInUserId: 12, search: "cip", status: "Inactive" }],
    ["get", "/suppliers", undefined, "sp_GetSuppliers", { loggedInUserId: 12, search: null, status: "All" }],
    ["get", "/suppliers?status=", undefined, "sp_GetSuppliers", { loggedInUserId: 12, search: null, status: "All" }],
    ["get", "/storage-locations", undefined, "sp_GetStorageLocations @LoggedInUserId = :loggedInUserId", { loggedInUserId: 12 }],
    ["get", "/batches?medicineId=9&expiryStatus=expiring", undefined,
      "sp_GetMedicineBatches @LoggedInUserId = :loggedInUserId, @MedicineId = :medicineId, @Search = :search, @ExpiryStatus = :expiryStatus, @ExpiryWithinDays = :expiryWithinDays, @IncludeZeroStock = :includeZeroStock",
      { loggedInUserId: 12, medicineId: 9, search: null, expiryStatus: "EXPIRING", expiryWithinDays: 30, includeZeroStock: 1 }],
    ["get", "/stock-movements?medicineId=9&fromDate=2026-10-01", undefined,
      "sp_GetStockMovements @LoggedInUserId = :loggedInUserId, @MedicineId = :medicineId, @BatchId = :batchId, @MovementType = :movementType, @FromDate = :fromDate, @ToDate = :toDate, @TopN = :topN",
      { loggedInUserId: 12, medicineId: 9, batchId: null, movementType: null, fromDate: "2026-10-01", toDate: null, topN: 500 }],
    ["put", "/medicines/9", { sellingPrice: 7, storageLocation: "Rack A1" },
      "sp_UpdateMedicine @LoggedInUserId = :loggedInUserId, @MedicineId = :medicineId, @PurchasePrice = :purchasePrice, @SellingPrice = :sellingPrice, @SupplierId = :supplierId, @ReorderLevel = :reorderLevel, @DispensingRule = :dispensingRule, @PackSize = :packSize, @StorageLocation = :storageLocation",
      { loggedInUserId: 12, medicineId: 9, purchasePrice: null, sellingPrice: 7, supplierId: null, reorderLevel: null, dispensingRule: null, packSize: null, storageLocation: "Rack A1" }],
    ["post", "/medicines/9/adjust-stock", { batchId: 4, adjustmentType: "Damaged", quantity: 3, reason: "Broken strip" },
      "sp_AdjustStock @LoggedInUserId = :loggedInUserId, @MedicineId = :medicineId, @BatchId = :batchId, @AdjustmentType = :adjustmentType, @Quantity = :quantity, @Reason = :reason, @Notes = :notes",
      { loggedInUserId: 12, medicineId: 9, batchId: 4, adjustmentType: "Damaged", quantity: 3, reason: "Broken strip", notes: null }],
  ])("%s %s calls the procedure with exactly its parameters", async (method, path, body, sql, replacements) => {
    const res = await api(method, path).send(body);
    expect(res.status).toBe(200);
    expect(sqlOf()).toContain(`EXEC dbo.${sql}`);
    expect(paramsOf()).toEqual(replacements);
  });

  it("creates a medicine with every sp_CreateMedicine parameter (defaults filled)", async () => {
    query.mockResolvedValue([{ StatusCode: 201, success: true, message: "Montelukast 10mg added.", id: 9, MedicineId: 9, BatchId: 4 }]);
    const res = await api("post", "/medicines").send(newMedicine);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ message: "Montelukast 10mg added.", data: { MedicineId: 9, BatchId: 4 } });
    expect(paramsOf()).toEqual({ loggedInUserId: 12, ...newMedicine, genericName: null, dosageForm: "Tablet", dispensingRule: "Unit", packSize: null });
    expect(sqlOf()).toContain("@StorageLocation = :storageLocation");
  });

  it("lists medicines with paging meta and drops total_rows", async () => {
    query.mockResolvedValue([{ id: 1, medicine_name: "A", total_rows: 42 }, { id: 2, medicine_name: "B", total_rows: 42 }]);
    const res = await api("get", "/medicines?status=Low Stock&sortBy=expiry&sortDir=DESC&pageNumber=2&pageSize=25");
    expect(res.body.data).toEqual([{ id: 1, medicine_name: "A" }, { id: 2, medicine_name: "B" }]);
    expect(res.body.meta).toEqual({ pageNumber: 2, pageSize: 25, totalRows: 42 });
    expect(paramsOf()).toEqual({ loggedInUserId: 12, search: null, categoryId: null, supplierId: null, storageLocation: null, status: "Low Stock", sortBy: "expiry", sortDir: "desc", pageNumber: 2, pageSize: 25 });
    query.mockResolvedValue([]);
    expect((await api("get", "/medicines?pageSize=0")).body.meta).toEqual({ pageNumber: 1, pageSize: 0, totalRows: 0 });
  });

  it("treats blank query params (\"All\" filters) as not sent", async () => {
    query.mockResolvedValue([]);
    const res = await api("get", "/medicines?search=&categoryId=&supplierId=&storageLocation=&status=&sortBy=&pageNumber=&pageSize=");
    expect(res.status).toBe(200);
    expect(paramsOf()).toEqual({ loggedInUserId: 12, search: null, categoryId: null, supplierId: null, storageLocation: null, status: null, sortBy: "name", sortDir: "asc", pageNumber: 1, pageSize: 0 });
    expect((await api("get", "/batches?medicineId=&expiryStatus=&includeZeroStock=")).status).toBe(200);
    expect(paramsOf(1)).toMatchObject({ medicineId: null, expiryStatus: "ALL", includeZeroStock: 1 });
    expect((await api("get", "/stock-movements?batchId=&movementType=&fromDate=&topN=")).status).toBe(200);
    expect(paramsOf(2)).toMatchObject({ batchId: null, movementType: null, fromDate: null, topN: 500 });
  });

  it("splits sp_GetMedicineById's three result sets", async () => {
    query.mockResolvedValue([
      { id: 9, medicine_name: "Montelukast 10mg", usable_stock: 100 },
      { batch_id: 4, batch_number: "MTK-2601", quantity: 60 },
      { batch_id: 5, batch_number: "MTK-2602", quantity: 40 },
      { purchase_order_id: 7, po_number: "PO-7", quantity_due: 50 },
    ]);
    const res = await api("get", "/medicines/9", admin);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      id: 9, medicine_name: "Montelukast 10mg", usable_stock: 100,
      batches: [{ batch_id: 4, batch_number: "MTK-2601", quantity: 60 }, { batch_id: 5, batch_number: "MTK-2602", quantity: 40 }],
      onOrder: [{ purchase_order_id: 7, po_number: "PO-7", quantity_due: 50 }],
    });
    expect(paramsOf()).toEqual({ loggedInUserId: 5, medicineId: 9 });
  });

  it("maps the inventory THROW numbers to HTTP statuses", async () => {
    for (const [number, status] of [[51010, 404], [56010, 403], [56020, 400], [56011, 400], [56030, 409]]) {
      query.mockRejectedValueOnce(thrown(number, `error ${number}`));
      const res = await api("get", "/medicines/9");
      expect([res.status, res.body.message]).toEqual([status, `error ${number}`]);
    }
  });

  it("passes the procedures' StatusCode rows through", async () => {
    query.mockResolvedValue([{ StatusCode: 409, success: false, message: "Batch MTK-2601 has only 2 units - cannot remove 3." }]);
    const res = await api("post", "/medicines/9/adjust-stock").send({ batchId: 4, adjustmentType: "Lost", quantity: 3, reason: "Missing" });
    expect([res.status, res.body.message]).toEqual([409, "Batch MTK-2601 has only 2 units - cannot remove 3."]);
  });

  it("returns the summary row", async () => {
    query.mockResolvedValue([{ total_medicines: 10, low_stock: 2, expiring_soon: 1, critical_stock: 0 }]);
    expect((await api("get", "/summary")).body.data).toEqual({ total_medicines: 10, low_stock: 2, expiring_soon: 1, critical_stock: 0 });
    // sp_GetInventorySummary gained @LoggedInUserId after the first release; it must come from the token.
    expect(sqlOf()).toContain("EXEC dbo.sp_GetInventorySummary @LoggedInUserId = :loggedInUserId");
    expect(paramsOf()).toEqual({ loggedInUserId: 12 });
  });

  it("accepts the stock-alert review activity types", async () => {
    for (const activityType of ["alert_reviewed", "alert_review_undone"]) {
      const res = await api("post", "/activity").send({ activityType, message: "Paracetamol low stock alert reviewed", recordId: 1 });
      expect(res.status).toBe(201);
    }
    expect(paramsOf(1)).toMatchObject({ activityType: "alert_review_undone" });
  });

  it("logs activity with JSON values stringified", async () => {
    query.mockResolvedValue([{ AuditLogId: 3 }]);
    const res = await api("post", "/activity").send({ activityType: "Dispensed", message: "Dispensed 10 tabs", recordId: 9, newValue: { qty: 10 } });
    expect(res.status).toBe(201);
    expect(paramsOf()).toEqual({ loggedInUserId: 12, activityType: "dispensed", message: "Dispensed 10 tabs", module: "Pharmacy", tableName: null, recordId: "9", oldValueJson: null, newValueJson: '{"qty":10}' });
  });

  it("validates input and roles before calling the database", async () => {
    const { batchNumber, expiryDate, ...noBatch } = newMedicine;
    expect((await api("post", "/medicines").send(noBatch)).status).toBe(422); // stock > 0 needs batch + expiry
    expect((await api("post", "/medicines").send({ ...newMedicine, dispensingRule: "Pack" })).status).toBe(422); // pack needs packSize
    expect((await api("post", "/medicines").send({ ...newMedicine, expiryDate: "31/12/2027" })).status).toBe(422);
    expect((await api("post", "/medicines").send({ ...newMedicine, categoryId: undefined })).status).toBe(422);
    expect((await api("post", "/medicines/9/adjust-stock").send({ batchId: 4, adjustmentType: "Damaged", quantity: 3 })).status).toBe(422); // reason
    expect((await api("post", "/medicines/9/adjust-stock").send({ batchId: 4, adjustmentType: "Lost", quantity: -3, reason: "x" })).status).toBe(422);
    expect((await api("post", "/medicines/9/adjust-stock").send({ batchId: 4, adjustmentType: "Correction", quantity: -3 })).status).toBe(422); // reason
    expect((await api("post", "/medicines/9/adjust-stock").send({ batchId: 4, adjustmentType: "Expired", quantity: 0, reason: "x" })).status).toBe(422);
    expect((await api("post", "/medicines/9/adjust-stock").send({ batchId: 4, adjustmentType: "Stolen", quantity: 1, reason: "x" })).status).toBe(422);
    expect((await api("get", "/suppliers?status=Archived")).status).toBe(422);
    expect((await api("get", "/medicines?status=Unknown")).status).toBe(422);
    expect((await api("get", "/medicines?sortBy=price")).status).toBe(422);
    expect((await api("get", "/medicines/abc")).status).toBe(422);
    expect((await api("get", "/batches?expiryStatus=SOON")).status).toBe(422);
    expect((await api("get", "/stock-movements?movementType=Theft")).status).toBe(422);
    expect((await api("post", "/activity").send({ activityType: "hacked", message: "x" })).status).toBe(422);
    expect((await api("get", "/summary", patient)).status).toBe(403);
    expect((await api("get", "/storage-locations", patient)).status).toBe(403);
    expect((await request(app).get("/api/v1/pharmacy-inventory/summary")).status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it("a Correction may add stock without a reason", async () => {
    const res = await api("post", "/medicines/9/adjust-stock").send({ batchId: 4, adjustmentType: "Correction", quantity: 5 });
    expect(res.status).toBe(200);
    expect(paramsOf()).toMatchObject({ quantity: 5, reason: null });
  });
});

describe("pharmacy inventory - add new category / supplier, dosage forms", () => {
  let query;
  beforeEach(() => { query = jest.spyOn(sequelize, "query").mockResolvedValue([]); });
  afterEach(() => jest.restoreAllMocks());
  const sqlOf = (i = 0) => query.mock.calls[i][0].replace(/\s+/g, " ");
  const paramsOf = (i = 0) => query.mock.calls[i][1].replacements;

  it("creates a category", async () => {
    query.mockResolvedValue([{ success: true, StatusCode: 201, message: 'Category "Antihistamine" added.', CategoryId: 7, CategoryName: "Antihistamine" }]);
    const res = await api("post", "/categories").send({ categoryName: " Antihistamine ", description: "Allergy relief" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ message: 'Category "Antihistamine" added.', data: { CategoryId: 7, CategoryName: "Antihistamine" } });
    expect(sqlOf()).toContain("EXEC dbo.sp_CreateMedicineCategory @LoggedInUserId = :loggedInUserId, @CategoryName = :categoryName, @Description = :description");
    expect(paramsOf()).toEqual({ loggedInUserId: 12, categoryName: "Antihistamine", description: "Allergy relief" });
    await api("post", "/categories").send({ categoryName: "Antacid" });
    expect(paramsOf(1)).toEqual({ loggedInUserId: 12, categoryName: "Antacid", description: null });
  });

  it("creates a supplier", async () => {
    query.mockResolvedValue([{ success: true, StatusCode: 201, message: 'Supplier "Medline" added.', SupplierId: 9, SupplierName: "Medline" }]);
    const res = await api("post", "/suppliers").send({ supplierName: "Medline", phone: "98765 43210", email: "Orders@Medline.example" });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ SupplierId: 9, SupplierName: "Medline" });
    expect(sqlOf()).toContain("EXEC dbo.sp_CreateSupplier @LoggedInUserId = :loggedInUserId, @SupplierName = :supplierName, @ContactPerson = :contactPerson, @Phone = :phone, @Email = :email, @Address = :address");
    expect(paramsOf()).toEqual({ loggedInUserId: 12, supplierName: "Medline", contactPerson: null, phone: "98765 43210", email: "orders@medline.example", address: null });
  });

  it("accepts a 500-character address and passes the procedure's response through", async () => {
    query.mockResolvedValue([{ success: true, StatusCode: 201, message: "Supplier created successfully.", SupplierId: 11 }]);
    const res = await api("post", "/suppliers").send({ supplierName: "Medline", phone: "9876543210", address: "a".repeat(500) });
    expect([res.status, res.body.message, res.body.data]).toEqual([201, "Supplier created successfully.", { success: true, message: "Supplier created successfully.", SupplierId: 11 }]);
  });

  it("returns a duplicate as 409", async () => {
    query.mockResolvedValue([{ success: false, StatusCode: 409, message: 'Supplier "Medline" already exists.' }]);
    const res = await api("post", "/suppliers").send({ supplierName: "Medline", phone: "9876543210" });
    expect([res.status, res.body.message]).toEqual([409, 'Supplier "Medline" already exists.']);
  });

  it("lists dosage forms", async () => {
    query.mockResolvedValue([{ DosageForm: "Capsule" }, { DosageForm: "Syrup" }]);
    const res = await api("get", "/dosage-forms");
    expect(res.body.data).toEqual([{ DosageForm: "Capsule" }, { DosageForm: "Syrup" }]);
    expect(sqlOf()).toContain("EXEC dbo.sp_GetDosageForms @LoggedInUserId = :loggedInUserId");
    expect(paramsOf()).toEqual({ loggedInUserId: 12 });
  });

  it("adds a dosage form", async () => {
    query.mockResolvedValue([{ success: true, StatusCode: 201, message: "Dosage form Spray added.", DosageFormId: 4, DosageForm: "Spray" }]);
    const res = await api("post", "/dosage-forms").send({ dosageForm: " Spray " });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ message: "Dosage form Spray added.", data: { DosageForm: "Spray" } });
    expect(sqlOf()).toContain("EXEC dbo.sp_CreateDosageForm @LoggedInUserId = :loggedInUserId, @DosageForm = :dosageForm");
    expect(paramsOf()).toEqual({ loggedInUserId: 12, dosageForm: "Spray" });
  });

  it("returns the procedures' own messages and drops the repeated list Message", async () => {
    query.mockResolvedValue([{ StatusCode: 200, DosageFormId: 1, DosageForm: "Gel", Message: "Dosage forms retrieved successfully." }]);
    expect((await api("get", "/dosage-forms")).body.data).toEqual([{ DosageFormId: 1, DosageForm: "Gel" }]);
    query.mockResolvedValue([{ StatusCode: 201, CategoryId: 8, CategoryName: "Vitamins", Message: "Medicine category created successfully." }]);
    const res = await api("post", "/categories").send({ categoryName: "Vitamins", description: "d".repeat(500) });
    expect([res.status, res.body.message, res.body.data]).toEqual([201, "Medicine category created successfully.", { CategoryId: 8, CategoryName: "Vitamins", Message: "Medicine category created successfully." }]);
    query.mockResolvedValue([{ StatusCode: 409, Message: "Dosage form already exists." }]);
    const dup = await api("post", "/dosage-forms").send({ dosageForm: "Gel" });
    expect([dup.status, dup.body.message]).toEqual([409, "Dosage form already exists."]);
  });

  it("validates before calling the database", async () => {
    expect((await api("post", "/categories").send({})).status).toBe(422);
    expect((await api("post", "/categories").send({ categoryName: "x".repeat(101) })).status).toBe(422);
    expect((await api("post", "/categories").send({ categoryName: "X", description: "d".repeat(501) })).status).toBe(422);
    expect((await api("post", "/suppliers").send({ supplierName: "Medline" })).status).toBe(422); // phone required
    expect((await api("post", "/suppliers").send({ supplierName: "Medline", phone: "abc" })).status).toBe(422);
    expect((await api("post", "/suppliers").send({ supplierName: "Medline", phone: "9876543210", email: "not-an-email" })).status).toBe(422);
    expect((await api("post", "/suppliers").send({ supplierName: "Medline", phone: "9876543210", address: "a".repeat(501) })).status).toBe(422);
    expect((await api("post", "/dosage-forms").send({ dosageForm: "Spray2" })).status).toBe(422);
    expect((await api("post", "/dosage-forms").send({ dosageForm: "x".repeat(31) })).status).toBe(422);
    expect((await api("post", "/dosage-forms").send({})).status).toBe(422);
    expect((await api("post", "/categories", patient).send({ categoryName: "X" })).status).toBe(403);
    expect(query).not.toHaveBeenCalled();
  });
});
