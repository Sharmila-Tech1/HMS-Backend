const { runSp } = require("../../utils/sp");
const { pharmacyPage } = require("../../utils/paginate");

// The DB team's purchase-order procedures (HIMS_Purchase_Order_Stored_Procedures_Final_2.sql).
// Each one checks @LoggedInUserId is an active Pharmacist / Admin / SuperAdmin and reports failures as
// { StatusCode, message } rows (runSp turns those into HTTP errors). Create / status change / receive
// write their own audit entry via sp_LogPharmacyActivity, and receiving creates the batches + stock movements.

const first = async (promise) => (await promise)[0];

// Every row repeats two counts: total_rows (matching the filters, for paging) and TotalOrders
// (every PO, unfiltered). Both move into meta. ponytail: an empty page can report neither, so they are 0 / null.
async function list(loggedInUserId, { search, status, receivableOnly, supplierId, pageNumber, pageSize }) {
  const statuses = String(status ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (statuses.length > 1) return listSeveralStatuses(loggedInUserId, { search, statuses, receivableOnly, supplierId, pageNumber, pageSize });
  const rows = await runSp(
    `EXEC dbo.sp_GetPurchaseOrders @LoggedInUserId = :loggedInUserId, @Search = :search, @Status = :status,
      @ReceivableOnly = :receivableOnly, @SupplierId = :supplierId, @PageNumber = :pageNumber, @PageSize = :pageSize`,
    { loggedInUserId, search, status, receivableOnly: receivableOnly ? 1 : 0, supplierId, pageNumber, pageSize }
  );
  const head = rows[0] ?? {};
  return {
    items: rows.map(({ total_rows, TotalRows, TotalOrders, ...row }) => row),
    meta: {
      pageNumber,
      pageSize,
      count: rows.length,
      totalRows: head.total_rows ?? head.TotalRows ?? 0,
      totalOrders: head.TotalOrders ?? null,
    },
  };
}

// The procedure takes one status, so for several we read every matching row unfiltered and keep the wanted ones.
// ponytail: fine for a pharmacy's order book; push the list into @Status (a comma list) when it grows large.
async function listSeveralStatuses(loggedInUserId, { search, statuses, receivableOnly, supplierId, pageNumber, pageSize }) {
  const rows = await runSp(
    `EXEC dbo.sp_GetPurchaseOrders @LoggedInUserId = :loggedInUserId, @Search = :search, @Status = :status,
      @ReceivableOnly = :receivableOnly, @SupplierId = :supplierId, @PageNumber = :pageNumber, @PageSize = :pageSize`,
    { loggedInUserId, search, status: null, receivableOnly: receivableOnly ? 1 : 0, supplierId, pageNumber: 1, pageSize: 0 }
  );
  const matching = rows
    .filter((r) => statuses.includes(r.Status))
    .map(({ total_rows, TotalRows, TotalOrders, ...row }) => row);
  const page = pharmacyPage(matching, { pageNumber, pageSize });
  return {
    items: page.data,
    meta: { ...page.meta, totalOrders: rows[0]?.TotalOrders ?? null },
  };
}

// Two result sets come back as ONE row array from the mssql driver: header (PoNumber) then lines
// (PurchaseOrderItemId). A missing PO is a 404 StatusCode row, thrown by runSp.
async function getById(loggedInUserId, purchaseOrderId) {
  const rows = await runSp(
    "EXEC dbo.sp_GetPurchaseOrderById @LoggedInUserId = :loggedInUserId, @PurchaseOrderId = :purchaseOrderId",
    { loggedInUserId, purchaseOrderId }
  );
  const header = rows.find((r) => !("PurchaseOrderItemId" in r));
  return { ...header, items: rows.filter((r) => "PurchaseOrderItemId" in r) };
}

// Create-order picker: active medicines with supplier, last price, stock, on-order and suggested qty.
const medicines = (loggedInUserId) =>
  runSp("EXEC dbo.sp_GetPurchaseOrderMedicines @LoggedInUserId = :loggedInUserId", { loggedInUserId });

// @Items is JSON with the procedure's PascalCase names: [{"MedicineId":12,"Quantity":182,"UnitCost":32.00}]
function create(loggedInUserId, { supplierId, expectedDelivery, priority, notes, items }) {
  const json = JSON.stringify(items.map((i) => ({ MedicineId: i.medicineId, Quantity: i.quantity, UnitCost: i.unitCost })));
  return first(runSp(
    `EXEC dbo.sp_CreatePurchaseOrder @LoggedInUserId = :loggedInUserId, @SupplierId = :supplierId,
      @ExpectedDelivery = :expectedDelivery, @Priority = :priority, @Notes = :notes, @Items = :items`,
    { loggedInUserId, supplierId, expectedDelivery, priority, notes, items: json }
  ));
}

// Pending Approval -> Approved -> Ordered, or Cancelled. Received states come only from receive().
function updateStatus(loggedInUserId, purchaseOrderId, newStatus) {
  return first(runSp(
    `EXEC dbo.sp_UpdatePurchaseOrderStatus @LoggedInUserId = :loggedInUserId, @PurchaseOrderId = :purchaseOrderId,
      @NewStatus = :newStatus`,
    { loggedInUserId, purchaseOrderId, newStatus }
  ));
}

// @Lines JSON: [{"PurchaseOrderItemId":7,"Quantity":200,"BatchNumber":"AMX-2601","ExpiryDate":"2027-12-31","PurchasePrice":32.00}]
// Quantity 0 = that line hasn't arrived; the procedure skips it.
function receive(loggedInUserId, purchaseOrderId, lines) {
  const json = JSON.stringify(lines.map((l) => ({
    PurchaseOrderItemId: l.purchaseOrderItemId, Quantity: l.quantity, BatchNumber: l.batchNumber,
    ExpiryDate: l.expiryDate, PurchasePrice: l.purchasePrice,
  })));
  return first(runSp(
    `EXEC dbo.sp_ReceiveGoods @LoggedInUserId = :loggedInUserId, @PurchaseOrderId = :purchaseOrderId, @Lines = :lines`,
    { loggedInUserId, purchaseOrderId, lines: json }
  ));
}

const recentReceipts = (loggedInUserId, { top }) =>
  runSp("EXEC dbo.sp_GetRecentReceipts @LoggedInUserId = :loggedInUserId, @Top = :top", { loggedInUserId, top });

module.exports = { list, getById, medicines, create, updateStatus, receive, recentReceipts };