# Pharmacy — Prescription APIs

**Base URL:** `http://<backend-host>:5000/api/v1`

Set it once in the frontend's `.env` as `VITE_API_BASE_URL`. The backend host changes often, so
nothing in the code should hard-code it.

Every route needs a Pharmacist, Admin or SuperAdmin token:

```
Authorization: Bearer <token>
Content-Type: application/json
```

Every response uses the same envelope:

```json
{ "success": true, "message": "...", "data": ..., "meta": { } }
```

`meta` appears only on the paged list.

**About the column names below.** Rows are passed through exactly as the stored procedures return
them — the API does not rename anything. The column names in these examples are the expected ones,
but they have not yet been verified against the database, because there is no prescription data
seeded yet. **Read fields defensively** (`row.PatientName ?? row.patientName`) until we have
confirmed a real response, and tell me any name that differs so I can correct this document.

What the API *does* guarantee, regardless of column names:

- the envelope above
- `meta` on the list, with the row count moved off the rows
- `medicines[]` and `batches[]` on one prescription, with each medicine carrying its own batches
- `receipt[]` and `balances[]` on a dispense
- `doctors[]` and `departments[]` on the filters call

---

# 1 — Prescription queue

Method and URL

```
GET /pharmacy-prescriptions
```

Query parameters, all optional

| Parameter | Values | Notes |
|---|---|---|
| `search` | text | Rx number, patient name, UHID or doctor |
| `status` | New, Pending Review, Partially Dispensed, Dispensed, Cancelled, On Hold, Active, Refill Due, Completed | the status column is shared with the doctor module, so all nine are filterable |
| `priority` | Low, Normal, Emergency | |
| `doctorId` | number | from API 2 |
| `departmentId` | number | from API 2 |
| `dateRange` | Today, 7 Days, 30 Days | **send nothing for "All dates"** — the string `All` is rejected |
| `queueOnly` | true / false | true returns only New, Pending Review and Partially Dispensed |
| `pageNumber` | number, default 1 | |
| `pageSize` | number, default 0 | **0 returns every matching row**; send a size to page |

Blank values are treated as not sent, so `?status=&priority=` is the same as sending neither.

Response — 200 OK

```json
{
  "success": true,
  "message": "2 prescription(s) found.",
  "data": [
    {
      "PrescriptionId": 9,
      "RxNumber": "RX-2042",
      "PatientId": 7,
      "PatientName": "Ramesh Iyer",
      "UHID": "UH-00231",
      "DoctorName": "Dr Rao",
      "Department": "Cardiology",
      "PrescribedOn": "2026-12-02T09:14:00.000Z",
      "Priority": "Emergency",
      "Status": "New",
      "Diagnosis": "Post-viral nausea",
      "AllergyWarning": null,
      "MedicineCount": 2,
      "PendingCount": 2
    },
    {
      "PrescriptionId": 8,
      "RxNumber": "RX-2041",
      "PatientId": 11,
      "PatientName": "Kavya Reddy",
      "UHID": "UH-00198",
      "DoctorName": "Dr Mehta",
      "Department": "General Medicine",
      "PrescribedOn": "2026-12-01T16:02:00.000Z",
      "Priority": "Normal",
      "Status": "Pending Review",
      "Diagnosis": "Asthma follow-up",
      "AllergyWarning": "Penicillin",
      "MedicineCount": 1,
      "PendingCount": 1
    }
  ],
  "meta": { "pageNumber": 1, "pageSize": 0, "count": 2, "totalRows": 2 }
}
```

`meta.totalRows` is the number of rows matching the filters — use it for the pager.
`meta.count` is how many came back in this response.

Response — 422 when a value is not allowed

```json
{
  "success": false,
  "message": "Validation failed.",
  "errors": [{ "field": "dateRange", "message": "\"dateRange\" must be one of [Today, 7 Days, 30 Days]" }]
}
```

---

# 2 — Filter options

Method and URL

```
GET /pharmacy-prescriptions/filters
```

Use this to fill the Doctor and Department dropdowns. The queue filters by **id**, so take the id
from here and show the name.

Response — 200 OK

```json
{
  "success": true,
  "message": "OK",
  "data": {
    "doctors": [
      { "DoctorId": 3, "DoctorName": "Dr Rao" },
      { "DoctorId": 4, "DoctorName": "Dr Mehta" }
    ],
    "departments": [
      { "DepartmentId": 5, "DepartmentName": "Cardiology" },
      { "DepartmentId": 6, "DepartmentName": "General Medicine" }
    ]
  }
}
```

Status and priority dropdowns need no API call — the allowed values are in API 1.

---

# 3 — Summary counts

Method and URL

```
GET /pharmacy-prescriptions/summary
```

For the dashboard and the notification bell.

Response — 200 OK

```json
{
  "success": true,
  "message": "OK",
  "data": { "NewCount": 4, "PendingReview": 2, "PartiallyDispensed": 1, "Dispensed": 11, "OnHold": 0, "Emergency": 1 }
}
```

A single object, not an array. The exact count names come from the procedure.

---

# 4 — One prescription, with medicines and batches

Method and URL

```
GET /pharmacy-prescriptions/:id
```

This is the dispensing screen's main call. It returns the prescription, its medicine lines, and
the batches each line may be dispensed from — **so no separate batches call is needed.**

Response — 200 OK

```json
{
  "success": true,
  "message": "OK",
  "data": {
    "PrescriptionId": 9,
    "RxNumber": "RX-2042",
    "PatientId": 7,
    "PatientName": "Ramesh Iyer",
    "UHID": "UH-00231",
    "DoctorName": "Dr Rao",
    "Department": "Cardiology",
    "PrescribedOn": "2026-12-02T09:14:00.000Z",
    "Priority": "Emergency",
    "Status": "New",
    "Diagnosis": "Post-viral nausea",
    "AllergyWarning": null,
    "Notes": "Review after 5 days",
    "medicines": [
      {
        "PrescriptionDetailId": 31,
        "MedicineId": 15,
        "MedicineName": "Ondansetron 4mg",
        "Dosage": "4mg",
        "Frequency": "Thrice daily",
        "Duration": "10 days",
        "Instructions": "Before food",
        "PrescribedQty": 30,
        "DispensedQty": 0,
        "Unit": "Tablet",
        "DispensingRule": "Unit",
        "PackSize": null,
        "UnitPrice": 4.5,
        "batches": [
          { "BatchId": 41, "MedicineId": 15, "BatchNumber": "OND-2601", "ExpiryDate": "2027-06-30", "Quantity": 120 },
          { "BatchId": 42, "MedicineId": 15, "BatchNumber": "OND-2602", "ExpiryDate": "2027-11-30", "Quantity": 60 }
        ]
      },
      {
        "PrescriptionDetailId": 32,
        "MedicineId": null,
        "MedicineName": "Montelukast 10mg",
        "Dosage": "10mg",
        "Frequency": "Once daily, night",
        "Duration": "10 days",
        "Instructions": "",
        "PrescribedQty": 10,
        "DispensedQty": 0,
        "batches": []
      }
    ],
    "batches": [
      { "BatchId": 41, "MedicineId": 15, "BatchNumber": "OND-2601", "ExpiryDate": "2027-06-30", "Quantity": 120 },
      { "BatchId": 42, "MedicineId": 15, "BatchNumber": "OND-2602", "ExpiryDate": "2027-11-30", "Quantity": 60 }
    ]
  }
}
```

How to read a line's availability:

| `MedicineId` | `batches` | Means |
|---|---|---|
| a number | has entries | **available** — dispense from the first-expiring batch |
| a number | empty | **out of stock**, or every batch expired |
| `null` | empty | **not stocked** — the hospital does not carry this medicine |

`DispensedQty` is the total already handed out across visits, so what remains is
`PrescribedQty - DispensedQty`.

The top-level `batches` array is the flat list as the procedure returned it. Prefer the `batches`
inside each medicine — they are already matched by `MedicineId`.

Response — 404

```json
{ "success": false, "message": "Prescription not found." }
```

---

# 5 — Change status

Method and URL

```
PATCH /pharmacy-prescriptions/:id/status
```

Request

```json
{ "status": "On Hold" }
```

```json
{ "status": "Cancelled", "reason": "Duplicate of RX-2040" }
```

| Button | `status` to send |
|---|---|
| Mark for review | `Pending Review` |
| Hold | `On Hold` |
| Resume | `Pending Review` |
| Cancel | `Cancelled` — **`reason` is required** |

`Dispensed` and `Partially Dispensed` are rejected with 422. Those are set by dispensing only.

Response — 200 OK

```json
{ "success": true, "message": "Prescription RX-2042 placed on hold.", "data": { "success": true, "message": "Prescription RX-2042 placed on hold." } }
```

Response — 409 when the procedure refuses the change

```json
{ "success": false, "message": "Cannot change status from Dispensed to On Hold." }
```

Response — 422 when a reason is missing on cancel

```json
{
  "success": false,
  "message": "Validation failed.",
  "errors": [{ "field": "reason", "message": "\"reason\" is required" }]
}
```

---

# 6 — Change priority

Method and URL

```
PATCH /pharmacy-prescriptions/:id/priority
```

Request

```json
{ "priority": "Emergency" }
```

Allowed: `Low`, `Normal`, `Emergency`. Anything else is 422 — note that `Urgent` is no longer a
valid value.

Response — 200 OK

```json
{ "success": true, "message": "Priority updated.", "data": { "success": true } }
```

---

# 7 — Dispense

Method and URL

```
POST /pharmacy-prescriptions/:id/dispense
```

Request

```json
{
  "items": [
    { "prescriptionDetailId": 31, "batchId": 41, "quantity": 10 }
  ],
  "allowOverPrescribed": false
}
```

| Field | Notes |
|---|---|
| `prescriptionDetailId` | from the medicine line in API 4 |
| `batchId` | from that medicine's `batches` |
| `quantity` | **always in units**, never packs — for a pack-only medicine send `packs × packSize` |
| `allowOverPrescribed` | optional, default false. True permits more than was prescribed |

A line may be left out entirely if nothing is being dispensed for it. The same
`prescriptionDetailId` must not appear twice in one request.

Response — 200 OK

```json
{
  "success": true,
  "message": "1 medicine(s) dispensed.",
  "data": {
    "success": true,
    "message": "1 medicine(s) dispensed.",
    "NewStatus": "Partially Dispensed",
    "receipt": [
      {
        "PrescriptionDetailId": 31,
        "MedicineName": "Ondansetron 4mg",
        "BatchNumber": "OND-2601",
        "ExpiryDate": "2027-06-30",
        "Quantity": 10,
        "UnitPrice": 4.5
      }
    ],
    "balances": [
      { "PrescriptionDetailId": 31, "MedicineName": "Ondansetron 4mg", "RemainingQty": 20 }
    ]
  }
}
```

`receipt` is what to print as the slip and the medicine labels. `balances` is what each line still
owes, for the "X remaining" display. `NewStatus` is `Dispensed` only when every medicine has
reached its prescribed quantity; otherwise `Partially Dispensed`.

Response — 400 when the procedure refuses the quantity

```json
{ "success": false, "message": "Quantity exceeds the prescribed amount." }
```

Response — 409 for a stock conflict

```json
{ "success": false, "message": "Batch OND-2601 does not have enough stock." }
```

---

# 8 — Patient prescription history

Method and URL

```
GET /pharmacy-prescriptions/patients/:patientId/history
```

Response — 200 OK

```json
{
  "success": true,
  "message": "2 prescription(s) found.",
  "data": [
    { "PrescriptionId": 6, "RxNumber": "RX-2039", "PrescribedOn": "2026-11-02T10:00:00.000Z", "DoctorName": "Dr Rao", "Status": "Dispensed", "MedicineCount": 3 },
    { "PrescriptionId": 4, "RxNumber": "RX-2031", "PrescribedOn": "2026-10-18T11:30:00.000Z", "DoctorName": "Dr Mehta", "Status": "Dispensed", "MedicineCount": 1 }
  ]
}
```

---

# 9 — Patient reports

Method and URL

```
GET /pharmacy-prescriptions/patients/:patientId/reports
```

Response — 200 OK

```json
{
  "success": true,
  "message": "1 report(s) found.",
  "data": [
    { "ReportId": 12, "ReportName": "CBC", "ReportType": "Lab", "ReportedOn": "2026-11-28T00:00:00.000Z", "FilePath": "uploads/reports/cbc-12.pdf" }
  ]
}
```

---

## Error codes used across all nine

| Status | When |
|---|---|
| 401 | missing or expired token |
| 403 | the account is not an active Pharmacist, Admin or SuperAdmin |
| 404 | the prescription does not exist |
| 409 | the procedure refused the change — wrong status transition, or not enough stock |
| 422 | a value failed validation; `errors[]` names the field |
| 500 | unexpected server or database error |

## Notes

- Dates come back as UTC ISO strings (`2026-12-02T09:14:00.000Z`). Format to IST for display.
- Send blank query parameters freely — `?status=` is treated as not sent. The one exception is
  `dateRange`, where "All dates" means **omit the parameter**; the string `All` is rejected.
- `pageSize=0` or omitting it returns every matching row. Send a page size when you want paging.
