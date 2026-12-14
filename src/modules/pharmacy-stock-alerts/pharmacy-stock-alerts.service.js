const { runSp } = require("../../utils/sp");
const { pharmacyPage } = require("../../utils/paginate");

// The DB team's Stock Alerts procedures (StockAlerts_SPs_FINAL_1.sql). Both check @LoggedInUserId's role.
// sp_GetStockAlerts returns one prioritised alert per medicine (OUT_OF_STOCK > EXPIRED > EXPIRING_SOON > LOW_STOCK)
// plus one per Pending Approval / Ordered purchase order, each with Severity and Reviewed.
// Note: it also deletes review marks for alerts that no longer exist, so a GET can write.

const SEVERITIES = { Critical: "critical", Warning: "warning", Information: "information" };

async function list(loggedInUserId, { type, search, daysToExpiry, pageNumber, pageSize }) {
  const rows = await runSp(
    `EXEC dbo.sp_GetStockAlerts @LoggedInUserId = :loggedInUserId, @AlertType = :type, @Search = :search,
      @DaysToExpiry = :daysToExpiry`,
    { loggedInUserId, type, search, daysToExpiry }
  );
  const items = rows.map(({ Message, ...row }) => row); // Message repeats the same text on every row
  // Counts for the page header and the Critical / Warning / Information groups.
  const meta = { total: items.length, critical: 0, warning: 0, information: 0, reviewed: 0 };
  for (const a of items) {
    if (SEVERITIES[a.Severity]) meta[SEVERITIES[a.Severity]] += 1;
    if (a.Reviewed) meta.reviewed += 1;
  }
  // Paging is cut after the counts, so the group badges always describe every active alert.
  const page = pharmacyPage(items, { pageNumber, pageSize });
  return { items: page.data, meta: { ...meta, totalRows: items.length, pageNumber: page.meta.pageNumber, pageSize: page.meta.pageSize, count: page.meta.count } };
}

// "Mark Reviewed" (reviewed = true) and its "Undo" (reviewed = false). Repeating either is a no-op 200.
async function setReview(loggedInUserId, { alertType, medicineId, purchaseOrderId, reviewed }) {
  const [row] = await runSp(
    `EXEC dbo.sp_SetStockAlertReview @LoggedInUserId = :loggedInUserId, @AlertType = :alertType,
      @MedicineId = :medicineId, @PurchaseOrderId = :purchaseOrderId, @Reviewed = :reviewed`,
    { loggedInUserId, alertType, medicineId, purchaseOrderId, reviewed: reviewed ? 1 : 0 }
  );
  return row ?? null;
}

module.exports = { list, setReview };