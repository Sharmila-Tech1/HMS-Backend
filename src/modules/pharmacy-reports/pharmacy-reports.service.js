const { runSp } = require("../../utils/sp");

// The DB team's Reports & Analytics procedures (Pharmacy_Reports_Analytics_SPs.sql). Each checks
// @LoggedInUserId's role (THROW 56010 -> 403) and its own inputs (THROW 56011 -> 400).

// One row per day, zero days included: Day, ReceivedCount, DispensedCount.
const dispensingTrend = (loggedInUserId, { fromDate, toDate }) =>
  runSp("EXEC dbo.sp_GetPharmacyDispensingTrend @LoggedInUserId = :loggedInUserId, @FromDate = :fromDate, @ToDate = :toDate",
    { loggedInUserId, fromDate, toDate });

// One row per month, oldest first, zero months included: MonthStart, Amount.
const purchaseSpending = (loggedInUserId, { months }) =>
  runSp("EXEC dbo.sp_GetPurchaseSpendingByMonth @LoggedInUserId = :loggedInUserId, @Months = :months",
    { loggedInUserId, months });

// MedicineId, MedicineName, QuantityDispensed; highest first.
const topMedicines = (loggedInUserId, { fromDate, toDate, top }) =>
  runSp("EXEC dbo.sp_GetTopDispensedMedicines @LoggedInUserId = :loggedInUserId, @FromDate = :fromDate, @ToDate = :toDate, @Top = :top",
    { loggedInUserId, fromDate, toDate, top });

// One totals row: StockReceived, StockDispensed, StockReturned, ReturnedToSupplier, StockWrittenOff.
const stockMovements = async (loggedInUserId, { fromDate, toDate }) =>
  (await runSp("EXEC dbo.sp_GetStockMovementReport @LoggedInUserId = :loggedInUserId, @FromDate = :fromDate, @ToDate = :toDate",
    { loggedInUserId, fromDate, toDate }))[0] ?? null;

// One row: PrescriptionsReceived, PrescriptionsDispensed, PurchaseSpending.
const summary = async (loggedInUserId, { fromDate, toDate }) =>
  (await runSp("EXEC dbo.sp_GetPharmacyReportSummary @LoggedInUserId = :loggedInUserId, @FromDate = :fromDate, @ToDate = :toDate",
    { loggedInUserId, fromDate, toDate }))[0] ?? null;

module.exports = { dispensingTrend, purchaseSpending, topMedicines, stockMovements, summary };
