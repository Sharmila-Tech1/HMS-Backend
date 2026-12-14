const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const pharmacist = `Bearer ${signToken({ sub: 14, roleName: "Pharmacist" })}`;
const patient = `Bearer ${signToken({ sub: 40, roleName: "Patient" })}`;
const api = (method, path, token = pharmacist) =>
  request(app)[method](`/api/v1/pharmacy-prescriptions${path}`).set("Authorization", token);

const items = [{ prescriptionDetailId: 7, batchId: 41, quantity: 10 }];

describe("pharmacy prescriptions", () => {
  let query;
  beforeEach(() => {
    query = jest.spyOn(sequelize, "query").mockResolvedValue([{ success: true, StatusCode: 200, message: "Done." }]);
  });
  afterEach(() => jest.restoreAllMocks());

  const sqlOf = (i = 0) => query.mock.calls[i][0].replace(/\s+/g, " ");
  const paramsOf = (i = 0) => query.mock.calls[i][1].replacements;

  it("lists the queue with every filter, moving the row count into meta", async () => {
    query.mockResolvedValue([
      // a per-row count is still honoured, in case a procedure returns it that way
      { PrescriptionId: 9, RxNumber: "RX-2042", PatientName: "Ramesh Iyer", Priority: "Emergency", Status: "New", total_rows: 2 },
      { PrescriptionId: 8, RxNumber: "RX-2041", PatientName: "Kavya Reddy", Priority: "Normal", Status: "Pending Review", total_rows: 2 },
    ]);
    const res = await api("get", "/?search=RX-204&status=New&priority=Emergency&doctorId=3&departmentId=5&dateRange=7 Days&queueOnly=true&pageNumber=2&pageSize=10");
    expect(res.status).toBe(200);
    expect(res.body.meta).toEqual({ pageNumber: 2, pageSize: 10, count: 2, totalRows: 2 });
    expect(res.body.message).toBe("2 prescription(s) found.");
    expect(res.body.data[0].total_rows).toBeUndefined(); // the count lives in meta, not on the rows
    expect(sqlOf()).toContain("EXEC dbo.sp_Pharmacy_GetPrescriptions @LoggedInUserId = :loggedInUserId, @Search = :search, @Status = :status, @Priority = :priority, @DoctorId = :doctorId, @DepartmentId = :departmentId, @DateRange = :dateRange, @QueueOnly = :queueOnly, @PageNumber = :pageNumber, @PageSize = :pageSize");
    expect(paramsOf()).toEqual({
      loggedInUserId: 14, search: "RX-204", status: "New", priority: "Emergency",
      doctorId: 3, departmentId: 5, dateRange: "7 Days", queueOnly: 1, pageNumber: 2, pageSize: 10,
    });

    // Status is one shared column, so a doctor-side value must be filterable, not rejected.
    await api("get", "/?status=Active");
    expect(paramsOf(1).status).toBe("Active");

    // "All" filters arrive as empty strings and must not be sent as "".
    query.mockResolvedValue([]);
    const blank = await api("get", "/?search=&status=&priority=&doctorId=&departmentId=&dateRange=&queueOnly=&pageNumber=&pageSize=");
    expect(blank.body.meta).toEqual({ pageNumber: 1, pageSize: 0, count: 0, totalRows: 0 });
    // "All dates" on the screen must reach the procedure as NULL, never the string "All".
    expect(paramsOf(2)).toEqual({
      loggedInUserId: 14, search: null, status: null, priority: null,
      doctorId: null, departmentId: null, dateRange: null, queueOnly: 0, pageNumber: 1, pageSize: 0,
    });
  });

  it("takes totalRows from the procedure's second result set, not from the rows", async () => {
    // sp_Pharmacy_GetPrescriptions returns the prescriptions, then one row carrying TotalRows.
    // The driver merges them, so the count row must be pulled out or it shows as an extra row.
    query.mockResolvedValue([
      { PrescriptionId: 9, RxNumber: "RX-2042" },
      { PrescriptionId: 8, RxNumber: "RX-2041" },
      { PrescriptionId: 7, RxNumber: "RX-2040" },
      { TotalRows: 3 },
    ]);
    const res = await api("get", "/");
    expect(res.body.data).toHaveLength(3);                       // the count row is not a prescription
    expect(res.body.meta).toEqual({ pageNumber: 1, pageSize: 0, count: 3, totalRows: 3 });
    expect(res.body.message).toBe("3 prescription(s) found.");

    // Paged: the procedure's total is larger than the page.
    query.mockResolvedValue([{ PrescriptionId: 9 }, { PrescriptionId: 8 }, { TotalRows: 57 }]);
    const paged = await api("get", "/?pageNumber=2&pageSize=2");
    expect(paged.body.meta).toMatchObject({ count: 2, totalRows: 57 });

    // No count row, or a procedure that wrongly says 0: never report 0 while rows came back.
    query.mockResolvedValue([{ PrescriptionId: 9 }, { PrescriptionId: 8 }]);
    expect((await api("get", "/")).body.meta.totalRows).toBe(2);
    query.mockResolvedValue([{ PrescriptionId: 9 }, { TotalRows: 0 }]);
    expect((await api("get", "/")).body.meta.totalRows).toBe(1);

    query.mockResolvedValue([{ TotalRows: 0 }]);
    const empty = await api("get", "/");
    expect(empty.body.data).toEqual([]);
    expect(empty.body.meta).toMatchObject({ count: 0, totalRows: 0 });
  });

  it("splits the filter procedure's two result sets into doctors and departments", async () => {
    query.mockResolvedValue([
      { DoctorId: 3, DoctorName: "Dr Rao" },
      { DoctorId: 4, DoctorName: "Dr Mehta" },
      { DepartmentId: 5, DepartmentName: "Cardiology" },
    ]);
    const res = await api("get", "/filters");
    expect(res.body.data.doctors).toHaveLength(2);
    expect(res.body.data.departments).toEqual([{ DepartmentId: 5, DepartmentName: "Cardiology" }]);
    expect(sqlOf()).toContain("EXEC dbo.sp_GetPrescriptionFilters @LoggedInUserId = :loggedInUserId");

    query.mockResolvedValue([{ NewCount: 4, PendingReview: 2, Dispensed: 11 }]);
    const sum = await api("get", "/summary");
    expect(sum.body.data).toEqual({ NewCount: 4, PendingReview: 2, Dispensed: 11 }); // one row, not an array
    expect(paramsOf(1)).toEqual({ loggedInUserId: 14 });
  });

  it("splits the prescription into header, medicines and the batches each may be dispensed from", async () => {
    query.mockResolvedValue([
      { PrescriptionId: 9, RxNumber: "RX-2042", PatientName: "Ramesh Iyer", Status: "New" },
      { PrescriptionDetailId: 31, MedicineId: 15, MedicineName: "Ondansetron 4mg", PrescribedQty: 30, DispensedQty: 0 },
      { PrescriptionDetailId: 32, MedicineId: null, MedicineName: "Montelukast 10mg", PrescribedQty: 10, DispensedQty: 0 },
      { BatchId: 41, MedicineId: 15, BatchNumber: "OND-2601", ExpiryDate: "2027-06-30", Quantity: 120 },
      { BatchId: 42, MedicineId: 15, BatchNumber: "OND-2602", ExpiryDate: "2027-11-30", Quantity: 60 },
    ]);
    const res = await api("get", "/9");
    expect(res.status).toBe(200);
    expect(res.body.data.RxNumber).toBe("RX-2042");
    expect(res.body.data.medicines).toHaveLength(2);
    // Batches are attached to the medicine they belong to, so the screen needs no second call.
    expect(res.body.data.medicines[0].batches.map((b) => b.BatchId)).toEqual([41, 42]);
    // A medicine the hospital does not stock has no id and so no batches.
    expect(res.body.data.medicines[1].batches).toEqual([]);
    expect(res.body.data.batches).toHaveLength(2);
    expect(paramsOf()).toEqual({ loggedInUserId: 14, prescriptionId: 9 });

    // An unrecognised result set is kept rather than dropped.
    query.mockResolvedValue([{ PrescriptionId: 9 }, { SomethingNew: "keep me" }]);
    expect((await api("get", "/9")).body.data.other).toEqual([{ SomethingNew: "keep me" }]);

    query.mockResolvedValue([]);
    const missing = await api("get", "/999");
    expect([missing.status, missing.body.message]).toEqual([404, "Prescription not found."]);
  });

  it("dispenses, sending items as PascalCase JSON and splitting the three result sets", async () => {
    query.mockResolvedValue([
      { success: true, StatusCode: 200, message: "2 medicine(s) dispensed.", NewStatus: "Partially Dispensed" },
      { PrescriptionDetailId: 31, MedicineName: "Ondansetron 4mg", BatchNumber: "OND-2601", ExpiryDate: "2027-06-30", Quantity: 10, SellingPrice: 4.5 },
      { PrescriptionDetailId: 31, MedicineName: "Ondansetron 4mg", RemainingQuantity: 20 },
    ]);
    const res = await api("post", "/9/dispense").send({ items });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe("2 medicine(s) dispensed.");
    expect(res.body.data.NewStatus).toBe("Partially Dispensed");
    expect(res.body.data.receipt).toHaveLength(1);
    expect(res.body.data.balances).toEqual([{ PrescriptionDetailId: 31, MedicineName: "Ondansetron 4mg", RemainingQuantity: 20 }]);
    expect(sqlOf()).toContain("EXEC dbo.sp_Pharmacy_UpdateDispenseStatus @LoggedInUserId = :loggedInUserId, @PrescriptionId = :prescriptionId, @Items = :items, @IPAddress = :ipAddress, @AllowOverPrescribed = :allowOverPrescribed");
    const p = paramsOf();
    expect(JSON.parse(p.items)).toEqual([{ PrescriptionDetailId: 7, BatchId: 41, Quantity: 10 }]);
    expect(p).toMatchObject({ loggedInUserId: 14, prescriptionId: 9, allowOverPrescribed: 0 });
    expect(typeof p.ipAddress).toBe("string"); // taken from the request, for the audit entry

    await api("post", "/9/dispense").send({ items, allowOverPrescribed: true });
    expect(paramsOf(1).allowOverPrescribed).toBe(1);
  });

  it("changes status and priority", async () => {
    query.mockResolvedValue([{ success: true, StatusCode: 200, message: "Prescription RX-2042 placed on hold." }]);
    const res = await api("patch", "/9/status").send({ status: "On Hold" });
    expect(res.body.message).toBe("Prescription RX-2042 placed on hold.");
    expect(sqlOf()).toContain("EXEC dbo.sp_SetPrescriptionStatus @LoggedInUserId = :loggedInUserId, @PrescriptionId = :prescriptionId, @NewStatus = :newStatus, @Reason = :reason");
    expect(paramsOf()).toEqual({ loggedInUserId: 14, prescriptionId: 9, newStatus: "On Hold", reason: null });

    await api("patch", "/9/status").send({ status: "Cancelled", reason: "Duplicate of RX-2040" });
    expect(paramsOf(1)).toMatchObject({ newStatus: "Cancelled", reason: "Duplicate of RX-2040" });

    await api("patch", "/9/priority").send({ priority: "Emergency" });
    expect(sqlOf(2)).toContain("EXEC dbo.sp_SetPrescriptionPriority @LoggedInUserId = :loggedInUserId, @PrescriptionId = :prescriptionId, @Priority = :priority");
    expect(paramsOf(2)).toEqual({ loggedInUserId: 14, prescriptionId: 9, priority: "Emergency" });
  });

  it("serves a patient's history and reports, both scoped by the caller", async () => {
    query.mockResolvedValue([{ RxNumber: "RX-2039", DispensedOn: "2026-11-02" }]);
    expect((await api("get", "/patients/7/history")).body.data).toHaveLength(1);
    expect(sqlOf()).toContain("EXEC dbo.sp_GetPatientPrescriptionHistory @LoggedInUserId = :loggedInUserId, @PatientId = :patientId");
    expect(paramsOf()).toEqual({ loggedInUserId: 14, patientId: 7 });

    await api("get", "/patients/7/reports");
    // sp_GetPatientReports now takes the caller too, so the procedure checks the role itself.
    expect(sqlOf(1)).toContain("EXEC dbo.sp_GetPatientReports @LoggedInUserId = :loggedInUserId, @PatientId = :patientId");
    expect(paramsOf(1)).toEqual({ loggedInUserId: 14, patientId: 7 });
  });

  it("passes the procedures' error rows through", async () => {
    query.mockResolvedValue([{ success: false, StatusCode: 409, message: "Cannot change status from Dispensed to On Hold." }]);
    const res = await api("patch", "/9/status").send({ status: "On Hold" });
    expect([res.status, res.body.message]).toEqual([409, "Cannot change status from Dispensed to On Hold."]);

    query.mockResolvedValue([{ success: false, StatusCode: 400, message: "Quantity exceeds the prescribed amount." }]);
    expect((await api("post", "/9/dispense").send({ items })).status).toBe(400);
  });

  it("validates input and roles before calling the database", async () => {
    const dispense = (body) => api("post", "/9/dispense").send(body);
    expect((await api("patch", "/9/status").send({ status: "Dispensed" })).status).toBe(422); // set by dispensing only
    expect((await api("patch", "/9/status").send({ status: "New" })).status).toBe(422);       // Resume uses Pending Review
    expect((await api("patch", "/9/status").send({ status: "Cancelled" })).status).toBe(422); // reason required
    expect((await api("patch", "/9/priority").send({ priority: "Urgent" })).status).toBe(422); // Low / Normal / Emergency
    expect((await dispense({ items: [] })).status).toBe(422);
    expect((await dispense({ items: [{ prescriptionDetailId: 7, batchId: 41, quantity: 0 }] })).status).toBe(422);
    expect((await dispense({ items: [{ prescriptionDetailId: 7, quantity: 5 }] })).status).toBe(422); // batch required
    const dup = await dispense({ items: [...items, { prescriptionDetailId: 7, batchId: 42, quantity: 5 }] });
    expect([dup.status, dup.body.errors[0].message]).toEqual([422, "A prescription line can appear only once per dispense."]);
    expect((await api("get", "/?dateRange=Last Year")).status).toBe(422);
    expect((await api("get", "/?dateRange=All")).status).toBe(422); // "All" is not sent at all
    expect((await api("get", "/?status=Approved")).status).toBe(422);
    expect((await api("get", "/?doctorId=abc")).status).toBe(422);
    expect((await api("get", "/abc")).status).toBe(422);
    expect((await api("get", "/patients/abc/reports")).status).toBe(422);
    expect((await api("get", "/", patient)).status).toBe(403);
    expect((await request(app).get("/api/v1/pharmacy-prescriptions")).status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });
});
