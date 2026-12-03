# Stored procedure request — Pharmacist Prescriptions & Dispensing

**From:** Backend (pharmacist module) · **For:** DB team

The pharmacist portal's **Prescriptions** and **Dispensing** screens are the last two pharmacy
pages still running on demo data. The doctor and patient sides already exist
(`sp_Doctor_CreatePrescription`, `sp_Doctor_GetPrescriptions`, `sp_GetPatientPrescriptions` …),
so this request only covers what the **pharmacist** needs: read the queue, change a
prescription's status, and dispense stock against it.

Five procedures. Same conventions as the inventory set: `@LoggedInUserId` first, checked as an
active Pharmacist / Admin / SuperAdmin; failures as `THROW` or a `StatusCode` row; list filters,
sorting and paging inside the procedure.

---

## 1. `sp_Pharmacy_GetPrescriptionQueue`

The Prescriptions table. One row per prescription, newest first.

```sql
@LoggedInUserId  INT,
@Search          NVARCHAR(150) = NULL,  -- Rx number, patient name, UHID, doctor name
@Status          NVARCHAR(30)  = NULL,  -- NULL / 'All' = every status
@Priority        NVARCHAR(20)  = NULL,  -- Normal / Urgent
@FromDate        DATE          = NULL,
@ToDate          DATE          = NULL,
@PageNumber      INT           = 1,
@PageSize        INT           = 0      -- 0 = every matching row
```

Columns: `PrescriptionId`, `RxNumber`, `PatientId`, `PatientName`, `UHID`, `DoctorName`,
`Department`, `PrescribedOn`, `Priority`, `Status`, `Diagnosis`, `AllergyWarning`,
`MedicineCount`, `PendingCount` (prescribed medicines not yet fully dispensed), and
`total_rows = COUNT(*) OVER()` as the inventory procedures already do.

**Status values the screen uses:** `New`, `Pending Review`, `Partially Dispensed`, `Dispensed`,
`Cancelled`, `On Hold`. Please use exactly these strings so no mapping is needed on either side.

---

## 2. `sp_Pharmacy_GetPrescriptionById`

Opens one prescription for dispensing.

```sql
@LoggedInUserId  INT,
@PrescriptionId  INT
```

**Result set 1 — header:** the same columns as above, plus `Notes`.

**Result set 2 — one row per prescribed medicine:**

| Column | Why the screen needs it |
|---|---|
| `PrescriptionMedicineId` | the line's own id, sent back when dispensing |
| `MedicineName`, `Dosage`, `Frequency`, `Duration`, `Instructions` | shown to the pharmacist |
| `PrescribedQty` | how much was ordered |
| `DispensedQty` | total already dispensed across earlier visits |
| `MedicineId` | **the `medicines` row this line maps to, or NULL if the hospital doesn't stock it** |
| `OnHand` | usable stock, excluding expired batches |
| `ReorderLevel`, `DispensingRule`, `PackSize`, `SellingPrice`, `Unit` | pack rules and the receipt total |

`MedicineId` is the important one. The screen shows one of four states per line — available,
out of stock, not stocked, or stock present but all expired — and it can only tell them apart
with the link to the medicine row. `sp_Formulary_SearchMedicines` already has an `@InStockOnly`
parameter, so the link exists on the doctor's side; please return it here too.

Batches are **not** needed in this result set. The backend already serves them from
`sp_GetMedicineBatches`, and the screen picks the first-expiring batch from there.

A missing prescription should `THROW 51010` so it comes back as a 404, same as
`sp_GetMedicineById`.

---

## 3. `sp_Pharmacy_SetPrescriptionStatus`

The Mark for Review, Hold, Resume and Cancel buttons.

```sql
@LoggedInUserId  INT,
@PrescriptionId  INT,
@NewStatus       NVARCHAR(30),   -- 'Pending Review' | 'On Hold' | 'New' | 'Cancelled'
@Reason          NVARCHAR(500) = NULL   -- required for Cancelled
```

Allowed moves: `New → Pending Review`, anything except Dispensed/Cancelled `→ On Hold`,
`On Hold → New` (resume), and anything except Dispensed `→ Cancelled`. Anything else should
fail with a 409-style message naming both statuses, the way
`sp_UpdatePurchaseOrderStatus` does.

`Dispensed` and `Partially Dispensed` must **not** be settable here — only procedure 4 sets them.

---

## 4. `sp_Pharmacy_DispensePrescription`

The one that matters. Moves stock and closes the prescription.

```sql
@LoggedInUserId  INT,
@PrescriptionId  INT,
@LinesJson       NVARCHAR(MAX)   -- [{ "PrescriptionMedicineId": 7, "BatchId": 41, "Quantity": 10 }, ...]
```

Everything in one transaction: reduce each batch, write a `Dispense` stock movement carrying the
prescription reference, record what each patient received, recalculate the status, and log the
activity through `sp_LogPharmacyActivity`.

Four rules we'd rather have in the procedure than in the API, because the API can't enforce them
safely under concurrent use:

1. **Never dispense from an expired batch**, even if the pharmacist's screen offered it.
2. **Never dispense more than the batch holds** and never more than the line still needs.
3. **Partial dispensing is normal** — a line can be short, or left out entirely. The balance stays
   pending and can be dispensed later.
4. **The status is complete only when every prescribed medicine has reached its quantity**, counting
   earlier partial dispenses — not when the grand total across all medicines matches. Comparing
   totals lets a surplus of one medicine hide a shortfall in another. Otherwise the status is
   `Partially Dispensed`.

Return `NewStatus`, a `message`, and one row per line actually dispensed
(`PrescriptionMedicineId`, `MedicineName`, `BatchNumber`, `ExpiryDate`, `Quantity`,
`SellingPrice`) — the screen prints that as the receipt and the medicine labels.

If nothing could be dispensed, fail rather than returning an empty success, so the pharmacist
isn't told it worked.

---

## 5. `sp_Pharmacy_GetDispensingHistory`

What a patient has already collected, for the prescription's History tab.

```sql
@LoggedInUserId  INT,
@PatientId       INT = NULL,
@PrescriptionId  INT = NULL,   -- one of the two is required
@FromDate        DATE = NULL,
@ToDate          DATE = NULL,
@TopN            INT = 200
```

Columns: `DispensedOn`, `RxNumber`, `MedicineName`, `BatchNumber`, `Quantity`, `DispensedBy`.

---

## One question before you start

How is a prescribed medicine tied to a stocked medicine today — a foreign key from the
prescription medicine row to `medicines.id`, or matched on name and strength?

If it's a foreign key, procedures 2 and 4 are straightforward. If it's matched on text, we should
talk first: a pharmacist dispensing against a fuzzy name match is a patient-safety problem, not
just a data problem, and it would be worth adding the key before this work rather than after.

---

## Not in this request

Returns of dispensed medicines to stock, and any billing or payment step. The Returns screen
already uses `sp_CreateSupplierReturn` for supplier returns, and nothing in the current designs
asks for a patient refund path.
