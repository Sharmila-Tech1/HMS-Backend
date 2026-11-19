const { runSp } = require("../../utils/sp");

// The DB team's Expiry Tracking procedures (sp_GetExpiringBatches, sp_GetSupplierReturns, sp_CreateSupplierReturn,
// sp_UpdateSupplierReturnStatus). Rows are returned with the procedures' own column names.
// Each checks @LoggedInUserId's role and reports failures as { StatusCode, message } rows or THROW (runSp maps both).
// "Mark for disposal" on the page uses the existing
// POST /pharmacy-inventory/medicines/:id/adjust-stock (adjustmentType "Expired").

const first = async (promise) => (await promise)[0];

// Expiry Tracking tabs: Expired / Within 7 / 30 / 90 days / 90+ days.
const expiringBatches = (loggedInUserId, { bucket }) =>
  runSp("EXEC dbo.sp_GetExpiringBatches @LoggedInUserId = :loggedInUserId, @ExpiryBucket = :bucket", { loggedInUserId, bucket });

const supplierReturns = (loggedInUserId, { status }) =>
  runSp("EXEC dbo.sp_GetSupplierReturns @LoggedInUserId = :loggedInUserId, @Status = :status", { loggedInUserId, status });

// "Return to supplier" on an expired / expiring batch.
function createReturn(loggedInUserId, { batchId, quantity, reason, source }) {
  return first(runSp(
    `EXEC dbo.sp_CreateSupplierReturn @LoggedInUserId = :loggedInUserId, @BatchId = :batchId, @Quantity = :quantity,
      @Reason = :reason, @Source = :source`,
    { loggedInUserId, batchId, quantity, reason, source }
  ));
}

// Return status steps (page: Pending -> Dispatched -> Accepted); the procedure enforces the allowed moves.
function updateReturnStatus(loggedInUserId, returnId, { status, notes }) {
  return first(runSp(
    `EXEC dbo.sp_UpdateSupplierReturnStatus @LoggedInUserId = :loggedInUserId, @ReturnId = :returnId,
      @NewStatus = :status, @Notes = :notes`,
    { loggedInUserId, returnId, status, notes }
  ));
}

module.exports = { expiringBatches, supplierReturns, createReturn, updateReturnStatus };
