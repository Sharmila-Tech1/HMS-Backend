const { runSp } = require("../../utils/sp");

// Inventory stored procedures require @LoggedInUserId.
// The authenticated user ID is passed from the controller to the service.
// Route middleware also restricts access to authorized roles.

const first = async (promise) => (await promise)[0];
const bit = (value) => (value ? 1 : 0);
const json = (value) => (value == null || typeof value === "string" ? value ?? null : JSON.stringify(value));

function categories(loggedInUserId, { includeInactive }) {
  return runSp(
    "EXEC dbo.sp_GetMedicineCategories @LoggedInUserId = :loggedInUserId, @IncludeInactive = :includeInactive",
    { loggedInUserId, includeInactive: bit(includeInactive) }
  );
}

// @Status is All / Active / Inactive; rows carry IsActive, OpenOrders, LastOrderDate and MedicinesSupplied.
function suppliers(loggedInUserId, { search, status }) {
  return runSp(
    "EXEC dbo.sp_GetSuppliers @LoggedInUserId = :loggedInUserId, @Search = :search, @Status = :status",
    { loggedInUserId, search, status: status.charAt(0).toUpperCase() + status.slice(1) }
  );
}

// const storageLocations = () => runSp("EXEC dbo.sp_GetStorageLocations");
const storageLocations = (loggedInUserId) =>
  runSp(
    "EXEC dbo.sp_GetStorageLocations @LoggedInUserId = :loggedInUserId",
    { loggedInUserId }
  );

// "+ Add new" on the Add Medicine form (DB team's sp_CreateMedicineCategory / sp_CreateDosageForm /
// sp_CreateSupplier). A duplicate comes back as a 409 row
// (a supplier is a duplicate when its name OR phone already exists).
function createCategory(loggedInUserId, { categoryName, description }) {
  return first(runSp(
    `EXEC dbo.sp_CreateMedicineCategory @LoggedInUserId = :loggedInUserId, @CategoryName = :categoryName,
      @Description = :description`,
    { loggedInUserId, categoryName, description }
  ));
}

function createSupplier(loggedInUserId, { supplierName, contactPerson, phone, email, address }) {
  return first(runSp(
    `EXEC dbo.sp_CreateSupplier @LoggedInUserId = :loggedInUserId, @SupplierName = :supplierName,
      @ContactPerson = :contactPerson, @Phone = :phone, @Email = :email, @Address = :address`,
    { loggedInUserId, supplierName, contactPerson, phone, email, address }
  ));
}

// Active dosage forms (dbo.medicine_dosage_forms) for the Form dropdown: { DosageFormId, DosageForm }.
async function dosageForms(loggedInUserId) {
  const rows = await runSp("EXEC dbo.sp_GetDosageForms @LoggedInUserId = :loggedInUserId", { loggedInUserId });
  return rows.map(({ Message, ...row }) => row); // Message repeats the same text on every row
}

// "+ Add new form" on the Add Medicine form.
function createDosageForm(loggedInUserId, { dosageForm }) {
  return first(runSp(
    "EXEC dbo.sp_CreateDosageForm @LoggedInUserId = :loggedInUserId, @DosageForm = :dosageForm",
    { loggedInUserId, dosageForm }
  ));
}

// const summary = () => first(runSp("EXEC dbo.sp_GetInventorySummary"));
const summary = (loggedInUserId) =>
  first(
    runSp(
      "EXEC dbo.sp_GetInventorySummary @LoggedInUserId = :loggedInUserId",
      { loggedInUserId }
    )
  );
// Paged list; every row carries total_rows (COUNT(*) OVER()), moved into meta here.
async function medicines(loggedInUserId, filters) {
  const rows = await runSp(
    `EXEC dbo.sp_GetMedicines @LoggedInUserId = :loggedInUserId, @Search = :search, @CategoryId = :categoryId,
      @SupplierId = :supplierId, @StorageLocation = :storageLocation, @Status = :status, @SortBy = :sortBy,
      @SortDir = :sortDir, @PageNumber = :pageNumber, @PageSize = :pageSize`,
    { loggedInUserId, ...filters }
  );
  const totalRows = rows[0]?.total_rows ?? 0;
  return {
    items: rows.map(({ total_rows, ...row }) => row),
    meta: { pageNumber: filters.pageNumber, pageSize: filters.pageSize, totalRows },
  };
}

// sp_GetMedicineById returns 3 result sets; the mssql driver hands them back as ONE row array,
// so they are split by the columns each set has: overview (medicine_name), batches (batch_id),
// open purchase orders (purchase_order_id). A missing medicine is THROW 51010 -> 404 in runSp.
async function medicineById(loggedInUserId, medicineId) {
  const rows = await runSp("EXEC dbo.sp_GetMedicineById @LoggedInUserId = :loggedInUserId, @MedicineId = :medicineId", { loggedInUserId, medicineId });
  const medicine = rows.find((r) => "medicine_name" in r);
  return {
    ...medicine,
    batches: rows.filter((r) => "batch_id" in r),
    onOrder: rows.filter((r) => "purchase_order_id" in r),
  };
}

function batches(loggedInUserId, filters) {
  return runSp(
    `EXEC dbo.sp_GetMedicineBatches @LoggedInUserId = :loggedInUserId, @MedicineId = :medicineId, @Search = :search,
      @ExpiryStatus = :expiryStatus, @ExpiryWithinDays = :expiryWithinDays, @IncludeZeroStock = :includeZeroStock`,
    { loggedInUserId, ...filters, includeZeroStock: bit(filters.includeZeroStock) }
  );
}

function stockMovements(loggedInUserId, filters) {
  return runSp(
    `EXEC dbo.sp_GetStockMovements @LoggedInUserId = :loggedInUserId, @MedicineId = :medicineId, @BatchId = :batchId,
      @MovementType = :movementType, @FromDate = :fromDate, @ToDate = :toDate, @TopN = :topN`,
    { loggedInUserId, ...filters }
  );
}

function createMedicine(loggedInUserId, medicine) {
  return first(runSp(
    `EXEC dbo.sp_CreateMedicine @LoggedInUserId = :loggedInUserId, @CategoryId = :categoryId, @MedicineName = :medicineName,
      @Unit = :unit, @GenericName = :genericName, @Strength = :strength, @DosageForm = :dosageForm,
      @OpeningStock = :openingStock, @SupplierId = :supplierId, @BatchNumber = :batchNumber, @ExpiryDate = :expiryDate,
      @ReorderLevel = :reorderLevel, @DispensingRule = :dispensingRule, @PackSize = :packSize,
      @PurchasePrice = :purchasePrice, @SellingPrice = :sellingPrice, @StorageLocation = :storageLocation`,
    { loggedInUserId, ...medicine }
  ));
}

// Fields left null keep their current value (the procedure COALESCEs them).
function updateMedicine(loggedInUserId, medicineId, patch) {
  return first(runSp(
    `EXEC dbo.sp_UpdateMedicine @LoggedInUserId = :loggedInUserId, @MedicineId = :medicineId,
      @PurchasePrice = :purchasePrice, @SellingPrice = :sellingPrice, @SupplierId = :supplierId,
      @ReorderLevel = :reorderLevel, @DispensingRule = :dispensingRule, @PackSize = :packSize,
      @StorageLocation = :storageLocation`,
    { loggedInUserId, medicineId, ...patch }
  ));
}

function adjustStock(loggedInUserId, medicineId, adjustment) {
  return first(runSp(
    `EXEC dbo.sp_AdjustStock @LoggedInUserId = :loggedInUserId, @MedicineId = :medicineId, @BatchId = :batchId,
      @AdjustmentType = :adjustmentType, @Quantity = :quantity, @Reason = :reason, @Notes = :notes`,
    { loggedInUserId, medicineId, ...adjustment }
  ));
}

// For activity the save procedures don't already log (dispensed, po_created, expiry_alert, ...).
async function logActivity(loggedInUserId, { oldValue, newValue, ...activity }) {
  return (await first(runSp(
    `EXEC dbo.sp_LogPharmacyActivity @LoggedInUserId = :loggedInUserId, @ActivityType = :activityType, @Message = :message,
      @Module = :module, @TableName = :tableName, @RecordId = :recordId, @OldValueJson = :oldValueJson, @NewValueJson = :newValueJson`,
    { loggedInUserId, ...activity, oldValueJson: json(oldValue), newValueJson: json(newValue) }
  ))) ?? null;
}

module.exports = {
  categories, suppliers, storageLocations, summary, medicines, medicineById, batches, stockMovements,
  createMedicine, updateMedicine, adjustStock, logActivity, createCategory, createSupplier, dosageForms, createDosageForm,
};
