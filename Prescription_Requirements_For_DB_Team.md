# Prescriptions & Dispensing — requirements

Taken from the pharmacy and doctor frontends. Tables, keys and indexes are the DB team's choice.

---

## 1. Where the doctor and pharmacy modules connect

Five places where the two modules share data. Each one is a guarantee that has to hold in the
database, because neither frontend can enforce it alone.

| # | Link | Direction | Must hold |
|---|---|---|---|
| 1 | Prescribed medicine → stocked medicine | doctor writes, pharmacist reads | every prescribed line carries a valid `medicines` id |
| 2 | Stock levels | pharmacist owns, doctor reads | the doctor's medicine search reads live stock |
| 3 | The prescription itself | doctor creates, pharmacist works from it | one prescription, read by both |
| 4 | Dispensing | pharmacist writes, doctor sees the result | stock reduces and the prescription's fulfilment status changes |
| 5 | Status | two owners, one record | the two statuses in section 2 |

**1. Medicine identity.** The doctor's screen requires a medicine id on every prescribed line and
refuses to submit without one — it rejects free-text medicines with "MedicineId is required for
every medicine. Please pick each medicine from the medicine search dropdown." Each line sends
`medicineId`, `dosage`, `frequency`, `duration`, `instructions`, `prescribedQuantity`.

This is the most important link, and it already works. Please keep the guarantee: a prescribed line
should not be storable without a valid medicine id. If it were stored by name, the pharmacist would
be dispensing against a text match, which is a patient-safety problem rather than a data one.

**2. Stock visibility.** `sp_Formulary_SearchMedicines` already returns `MedicineId`,
`AvailableStock` and `Unit`, and takes `@InStockOnly`. The doctor's screen shows the stock figure
beside each medicine, marks out-of-stock entries, and has an "in stock only" toggle that is **off**
by default. So a doctor may deliberately prescribe something with no stock, and the pharmacy screen
shows that as "out of stock" rather than an error. Both behaviours are intended.

**3. The prescription.** Created by the doctor, read by the pharmacist through
`sp_Pharmacy_GetPrescriptions` and `sp_GetPrescriptionById`. The pharmacist never edits the
clinical content — not the medicines, quantities, dosages or instructions. The pharmacist only
changes the fulfilment status, the priority, and what has been dispensed.

**4. Dispensing writes back into pharmacy stock.** A dispense reduces a batch, writes a stock
movement, and records what the patient received. That means the doctor's next medicine search shows
the reduced stock. This is the only point where the prescription flow changes inventory.

**5. The pharmacist's line needs four fields that belong to the medicine, not the prescription:**
`Unit`, `DispensingRule`, `PackSize` and `SellingPrice`. They decide whether a medicine is
dispensed in units or whole packs, and they produce the receipt total. See section 7.

**Still undecided, and it needs the two frontend teams rather than the database:** when the
pharmacist dispenses, partly dispenses or cancels, should the doctor see it? The doctor portal
already lists `Dispensed` and `Partially Dispensed` among its values, which suggests it is
expected to. If a pharmacist cancels with a reason, should the doctor be able to read the reason?

---

## 2. Status

Two separate statuses on a prescription, because the two portals use different vocabularies today
and overwrite each other in one column.

| Status | Set by | Allowed values |
|---|---|---|
| Clinical | Doctor | `Active`, `Refill Due`, `Completed`, `Cancelled` |
| Fulfilment | Pharmacist | `New`, `Pending Review`, `On Hold`, `Partially Dispensed`, `Dispensed`, `Cancelled` |

- New prescription: clinical `Active`, fulfilment `New`.
- Dispensing writes the fulfilment status only.
- Neither side can set the other's column.

The doctor portal currently lists `New`, `Active`, `Refill Due`, `Completed`, `Dispensed`,
`Partially Dispensed`, `Cancelled` in one field, and the pharmacy portal lists the six fulfilment
values in the same field.

## 3. Priority

**Needs confirming before the procedure is written — the two frontend branches disagree:**

| Branch | Values |
|---|---|
| Latest pharmacy work | `Emergency`, `Normal`, `Low` |
| `development_code` | `Emergency`, `Urgent`, `Normal`, `Low` |

`Urgent` was removed from the pharmacy screen but the change has not merged. The API currently
accepts the three-value list. Please confirm which list is final; an allowed value the frontend
can never send becomes data nobody can produce or clean up.

Default `Normal` when not supplied.

---

## 4. `sp_Pharmacy_GetPrescriptions` — add parameters

```
@LoggedInUserId
@Search       (optional)
@Priority     (optional)
@Status       (optional)   -- NEW: any fulfilment status, NULL = all
@DoctorName   (optional)   -- NEW
@Department   (optional)   -- NEW
@FromDate     (optional)   -- NEW
@ToDate       (optional)   -- NEW
@PageNumber   (default 1)  -- NEW
@PageSize     (default 0)  -- NEW: 0 = every matching row
```

The screen filters on status, priority, doctor, department and a date range (Today / 7 days /
30 days). Those filters run in the browser today, which only works while the whole list is loaded.
Once the procedure pages the results, every filter has to be applied inside it or the filtered
rows and the counts will be wrong.

Columns: PrescriptionId, RxNumber, PatientId, PatientName, UHID, DoctorName, Department,
PrescribedOn, Priority, FulfilmentStatus, Diagnosis, AllergyWarning, Notes, MedicineCount,
PendingCount, `total_rows`. Newest first.

## 5. `sp_GetPrescriptionFilters` — output needed

The Doctor and Department dropdowns are built from the loaded prescriptions today. With paging they
would only list whoever appears on the current page, so this procedure needs to supply them:

- distinct doctor names across all prescriptions
- distinct departments across all prescriptions

Please confirm the column names and whether they come back as one result set or two.

## 6. `sp_GetPrescriptionSummary` — confirm what it is for

Nothing on the Prescriptions screen uses it; there are no summary tiles. Before building anything
to its shape, please say what it is intended to return, or leave it as delivered.

## 7. `sp_GetPrescriptionById` — add columns to the medicine lines

Existing parameters are fine. Each medicine line needs:

| Column | Note |
|---|---|
| PrescriptionMedicineId | sent back when dispensing |
| MedicineName, Dosage, Frequency, Duration, Instructions | |
| PrescribedQty | |
| DispensedQty | total already dispensed, across visits |
| MedicineId | NULL when the hospital does not stock it |
| Unit, DispensingRule, PackSize | pack dispensing |
| SellingPrice | receipt total |
| Refills | |

Header row first. Batches not needed — served from `sp_GetMedicineBatches`.

## 8. `sp_Pharmacy_UpdateDispenseStatus` — not yet delivered

```
@LoggedInUserId
@PrescriptionId
@Items       -- [{ "PrescriptionMedicineId": 7, "BatchId": 41, "Quantity": 10 }, ...]
@IPAddress
```

Quantity is always in units, never packs.

Enforced in the procedure, in one transaction:

1. Never dispense from an expired batch.
2. Never exceed the batch quantity or what the line still needs.
3. Partial dispensing allowed; the balance stays pending.
4. Fulfilment status is `Dispensed` only when every prescribed medicine has reached its quantity,
   counting earlier partial dispenses. Otherwise `Partially Dispensed`.

Also: reduce the batch, write a `Dispense` stock movement with the prescription reference, record
what the patient received, and log via `sp_LogPharmacyActivity`.

Returns: `NewStatus`, a message, and one row per dispensed line — PrescriptionMedicineId,
MedicineName, BatchNumber, ExpiryDate, Quantity, SellingPrice.

Fail rather than return an empty success when nothing could be dispensed.

## 9. `sp_SetPrescriptionStatus` — restrict values

Accept only `Pending Review`, `On Hold`, `Cancelled`. Reject `Dispensed` and `Partially Dispensed`
with a 409-style error — only dispensing sets those. Reject `Cancelled` without `@Reason`.

## 10. `sp_GetPatientReports` — add `@LoggedInUserId`

Currently takes only `@PatientId`, so it returns any patient's reports to any caller. Add the
parameter and the active Pharmacist / Admin / SuperAdmin check used by every other procedure.

## 11. Test data

`/pharmacy-prescriptions` returns 200 with zero rows. Please seed prescriptions for a few patients,
several medicines each, mixed fulfilment statuses, including one partly dispensed.
