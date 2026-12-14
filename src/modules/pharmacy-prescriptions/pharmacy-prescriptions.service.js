const { runSp } = require("../../utils/sp");

// The DB team's pharmacy prescription procedures (signatures of 03-Dec-2026). Every one takes
// @LoggedInUserId first and checks it is an active Pharmacist / Admin / SuperAdmin.
//
// Rows pass through as the procedures return them, the same as the other pharmacy modules - the
// frontend reads the procedures' own column names. Only the three procedures that return several
// result sets need unpacking, because the driver merges them into one flat array.

const first = async (promise) => (await promise)[0] ?? null;
const bit = (value) => (value ? 1 : 0);
const has = (row, ...keys) => keys.some((k) => Object.keys(row).some((c) => c.toLowerCase() === k));

// Paged queue. The procedure returns two result sets - the prescriptions, then a single row
// carrying TotalRows - and the driver merges them into one array. So the count row is pulled out
// here: left in, it would show as an extra row on the screen, and reading TotalRows off the first
// row finds nothing because that row is a prescription.
const countOf = (row) => row.TotalRows ?? row.total_rows;
const isCountRow = (row) => countOf(row) !== undefined && !has(row, "prescriptionid", "rxnumber");

async function list(loggedInUserId, filters) {
  const { pageNumber, pageSize, queueOnly } = filters;
  const rows = await runSp(
    `EXEC dbo.sp_Pharmacy_GetPrescriptions @LoggedInUserId = :loggedInUserId, @Search = :search,
      @Status = :status, @Priority = :priority, @DoctorId = :doctorId, @DepartmentId = :departmentId,
      @DateRange = :dateRange, @QueueOnly = :queueOnly, @PageNumber = :pageNumber, @PageSize = :pageSize`,
    { loggedInUserId, ...filters, queueOnly: bit(queueOnly) }
  );

  const countRow = rows.find(isCountRow);
  const items = rows.filter((row) => !isCountRow(row)).map(({ total_rows, TotalRows, ...row }) => row);
  // The count row wins; otherwise a per-row count, if the procedure ever returns one that way.
  // Never report 0 while rows came back - with pageSize 0 the total is simply the rows returned.
  const totalRows = Number(countOf(countRow ?? {}) ?? countOf(rows[0] ?? {}) ?? 0) || items.length;

  return {
    items,
    meta: { pageNumber, pageSize, count: items.length, totalRows },
  };
}

// Two result sets - doctors (DoctorId, DoctorName) then departments (DepartmentId, DepartmentName).
// The driver merges them, so they are split back apart here: the screen needs the id to filter by
// and the name to show, and a flat mixed list would be unusable.
async function filters(loggedInUserId) {
  const rows = await runSp("EXEC dbo.sp_GetPrescriptionFilters @LoggedInUserId = :loggedInUserId", { loggedInUserId });
  return {
    doctors: rows.filter((r) => has(r, "doctorid", "doctorname")),
    departments: rows.filter((r) => has(r, "departmentid", "departmentname")),
  };
}

const summary = (loggedInUserId) =>
  first(runSp("EXEC dbo.sp_GetPrescriptionSummary @LoggedInUserId = :loggedInUserId", { loggedInUserId }));

// Three result sets: the prescription, its medicines, and the batches that may be dispensed.
// The driver merges them, so they are split by the columns each set carries. Batch rows are
// matched first because a batch row also names a medicine.
async function getById(loggedInUserId, prescriptionId) {
  const rows = await runSp(
    "EXEC dbo.sp_GetPrescriptionById @LoggedInUserId = :loggedInUserId, @PrescriptionId = :prescriptionId",
    { loggedInUserId, prescriptionId }
  );
  const [header, ...rest] = rows;
  if (!header) return null;

  const medicines = [];
  const batches = [];
  const other = [];
  for (const row of rest) {
    if (has(row, "batchid", "batchnumber")) batches.push(row);
    else if (has(row, "prescriptiondetailid", "prescriptionmedicineid", "medicinename", "drugname")) medicines.push(row);
    else other.push(row);
  }
  // Each medicine carries the batches it can be dispensed from, so the screen needs no second call.
  const medicineIdOf = (row) => row.MedicineId ?? row.medicineId ?? null;
  const withBatches = medicines.map((m) => ({
    ...m,
    batches: batches.filter((b) => medicineIdOf(b) != null && medicineIdOf(b) === medicineIdOf(m)),
  }));

  return {
    ...header,
    medicines: withBatches,
    batches, // the flat list as returned, in case a batch row matches no medicine
    ...(other.length ? { other } : {}),
  };
}

const patientHistory = (loggedInUserId, patientId) =>
  runSp(
    "EXEC dbo.sp_GetPatientPrescriptionHistory @LoggedInUserId = :loggedInUserId, @PatientId = :patientId",
    { loggedInUserId, patientId }
  );

const patientReports = (loggedInUserId, patientId) =>
  runSp(
    "EXEC dbo.sp_GetPatientReports @LoggedInUserId = :loggedInUserId, @PatientId = :patientId",
    { loggedInUserId, patientId }
  );

const setStatus = (loggedInUserId, prescriptionId, { status, reason }) =>
  first(runSp(
    `EXEC dbo.sp_SetPrescriptionStatus @LoggedInUserId = :loggedInUserId, @PrescriptionId = :prescriptionId,
      @NewStatus = :newStatus, @Reason = :reason`,
    { loggedInUserId, prescriptionId, newStatus: status, reason }
  ));

const setPriority = (loggedInUserId, prescriptionId, priority) =>
  first(runSp(
    "EXEC dbo.sp_SetPrescriptionPriority @LoggedInUserId = :loggedInUserId, @PrescriptionId = :prescriptionId, @Priority = :priority",
    { loggedInUserId, prescriptionId, priority }
  ));

// Three result sets: the outcome, one receipt line per medicine dispensed, and the remaining
// balance per medicine. Items go to the procedure as PascalCase JSON, like @Items on
// sp_CreatePurchaseOrder. @IPAddress is the caller's address, for the audit entry.
async function dispense(loggedInUserId, prescriptionId, { items, allowOverPrescribed }, ipAddress) {
  const rows = await runSp(
    `EXEC dbo.sp_Pharmacy_UpdateDispenseStatus @LoggedInUserId = :loggedInUserId,
      @PrescriptionId = :prescriptionId, @Items = :items, @IPAddress = :ipAddress,
      @AllowOverPrescribed = :allowOverPrescribed`,
    {
      loggedInUserId,
      prescriptionId,
      ipAddress,
      allowOverPrescribed: bit(allowOverPrescribed),
      items: JSON.stringify(items.map((i) => ({
        PrescriptionDetailId: i.prescriptionDetailId,
        BatchId: i.batchId,
        Quantity: i.quantity,
      }))),
    }
  );

  const [outcome, ...rest] = rows;
  const receipt = [];
  const balances = [];
  const other = [];
  for (const row of rest) {
    if (has(row, "batchnumber", "sellingprice", "unitprice")) receipt.push(row);
    else if (has(row, "remainingquantity", "remainingqty", "balance", "pendingqty", "dueqty")) balances.push(row);
    else other.push(row);
  }
  return { ...(outcome ?? {}), receipt, balances, ...(other.length ? { other } : {}) };
}

module.exports = {
  list, filters, summary, getById, patientHistory, patientReports, setStatus, setPriority, dispense,
};
