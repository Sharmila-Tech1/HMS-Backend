# CareSphere HIMS — Pharmacy Expiry Tracking APIs

## Base URL

```text
http://10.10.10.86:5000/api/v1
```

---

# Frontend Base URL Setup

```js
const API_BASE = "http://10.10.10.86:5000/api/v1";
// set in src/axios/axios.js, or VITE_API_BASE_URL in the frontend .env
```

---

# Health Check

**Method:** `GET`

```text
http://10.10.10.86:5000/api/v1/health
```

---

# Common Rules

All these APIs need a **Pharmacist, Admin or SuperAdmin** token:

```text
Authorization: Bearer <pharmacist_token>
```

Every response has the same shape:

```json
{
  "success": true,
  "message": "OK",
  "data": { },
  "meta": { }
}
```

Errors:

```json
{
  "success": false,
  "message": "Reason shown to the user",
  "errors": [ { "field": "batchNumber", "message": "\"batchNumber\" is required" } ]
}
```

| Status | Meaning |
|---|---|
| 401 | No token / expired token (axios interceptor already redirects to /login) |
| 403 | Wrong role or inactive account |
| 404 | Record not found |
| 409 | Conflict (invalid status change, quantity more than batch stock) |
| 422 | Validation failed — `errors[]` lists each field |
| 400 | Other business rule from the database |


Notes:

- Dates are returned as ISO strings (`"2026-11-20T00:00:00.000Z"`) — use the first 10 characters for display.

- Dates sent in requests use `YYYY-MM-DD`.

- Tabs: bucket = `expired`, `7`, `30`, `90`, `90plus` (Within 7 / 30 / 90 days, 90+ days); empty = all batches. Each row's `Bucket` says which tab it belongs to.

- Return flow: **Pending → Dispatched → Accepted** (API 5).

- "Mark for disposal" uses the Inventory API: `POST /pharmacy-inventory/medicines/:id/adjust-stock` with `adjustmentType: "Expired"`.

- Blank query params (e.g. an "All" filter sent as an empty value) are ignored.


---

# 1 — Pharmacist login

**Method:** `POST`

```text
http://10.10.10.86:5000/api/v1/pharmacist-auth/login
```

### Body

```json
{
  "usernameOrEmail": "pharm1",
  "password": "Pharm@123"
}
```

### Example Response

```json
{
  "success": true,
  "message": "Signed in successfully.",
  "data": {
    "token": "<jwt — save as authToken in sessionStorage>",
    "user": {
      "UserId": 12,
      "Username": "pharm1",
      "Email": "pharm1@caresphere.example",
      "IsActive": true
    }
  }
}
```

`user` fields come from `sp_GetPharmacistForLogin`. Admin / SuperAdmin tokens (`/auth/admin-login`, `/auth/superadmin-login`) also work for every API here.

---

# 2 — Get expiring batches

**Method:** `GET`

```text
http://10.10.10.86:5000/api/v1/pharmacy-expiry/batches
```

Expiry Tracking batch table. Leave bucket empty to get every batch (the page loads this once and counts the tabs from each row's Bucket). Or pass a tab: expired | 7 | 30 | 90 | 90plus. Bucket in each row: EXPIRED | WITHIN_7_DAYS | WITHIN_30_DAYS | WITHIN_90_DAYS | OVER_90_DAYS.

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Query Params (all optional)

```text
?bucket=
```

### Example Response — 200 OK

```json
{
  "success": true,
  "message": "3 batch(es) found.",
  "data": [
    {
      "BatchId": 3,
      "MedicineId": 6,
      "MedicineName": "Cetirizine 10mg",
      "BatchNumber": "CTZ-2609",
      "ExpiryDate": "2026-09-30T00:00:00.000Z",
      "DaysLeft": -34,
      "Quantity": 50,
      "Unit": "Tablet",
      "SupplierId": 2,
      "SupplierName": "Cipla Ltd.",
      "Bucket": "EXPIRED"
    },
    {
      "BatchId": 7,
      "MedicineId": 2,
      "MedicineName": "Amoxicillin 250mg",
      "BatchNumber": "AMX-2611",
      "ExpiryDate": "2026-11-20T00:00:00.000Z",
      "DaysLeft": 17,
      "Quantity": 30,
      "Unit": "Capsule",
      "SupplierId": 4,
      "SupplierName": "Sun Pharma",
      "Bucket": "WITHIN_30_DAYS"
    },
    {
      "BatchId": 9,
      "MedicineId": 4,
      "MedicineName": "Pan 40",
      "BatchNumber": "PAN-2703",
      "ExpiryDate": "2027-03-31T00:00:00.000Z",
      "DaysLeft": 148,
      "Quantity": 120,
      "Unit": "Tablet",
      "SupplierId": 2,
      "SupplierName": "Cipla Ltd.",
      "Bucket": "OVER_90_DAYS"
    }
  ]
}
```

### Example Response — 422 Invalid bucket

```json
{
  "success": false,
  "message": "Validation failed.",
  "errors": [
    {
      "field": "bucket",
      "message": "bucket must be one of: expired, 7, 30, 90, 90plus (or empty for all)."
    }
  ]
}
```

---

# 3 — Get supplier returns

**Method:** `GET`

```text
http://10.10.10.86:5000/api/v1/pharmacy-expiry/returns
```

Returns log on Expiry Tracking. status filter: Pending | Dispatched | Accepted (empty = all).

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Query Params (all optional)

```text
?status=
```

### Example Response — 200 OK

```json
{
  "success": true,
  "message": "2 return(s) found.",
  "data": [
    {
      "ReturnId": 12,
      "ReturnNumber": "RET-0012",
      "CreatedAt": "2026-11-03T08:15:00.000Z",
      "MedicineId": 2,
      "MedicineName": "Amoxicillin 250mg",
      "BatchNumber": "AMX-2611",
      "ReturnType": "Supplier Return",
      "Quantity": 30,
      "Source": "Sun Pharma",
      "SupplierName": "Sun Pharma",
      "Reason": "Batch expiring in 17 days",
      "Status": "Pending"
    },
    {
      "ReturnId": 11,
      "ReturnNumber": "RET-0011",
      "CreatedAt": "2026-10-30T10:40:00.000Z",
      "MedicineId": 6,
      "MedicineName": "Cetirizine 10mg",
      "BatchNumber": "CTZ-2609",
      "ReturnType": "Supplier Return",
      "Quantity": 50,
      "Source": "Cipla Ltd.",
      "SupplierName": "Cipla Ltd.",
      "Reason": "Batch expired",
      "Status": "Dispatched"
    }
  ]
}
```

---

# 4 — Create supplier return

**Method:** `POST`

```text
http://10.10.10.86:5000/api/v1/pharmacy-expiry/returns
```

"Return to supplier" button on a batch. Required: batchId (from API 2), quantity >= 1 (not more than the batch stock), reason (max 500, e.g. "Batch expired" / "Batch expiring in N days"). source optional (max 150) - the page sends the supplier name. Starts as Pending.

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Body

```json
{
  "batchId": 7,
  "quantity": 30,
  "reason": "Batch expiring in 17 days",
  "source": "Sun Pharma"
}
```

### Example Response — 201 Created

```json
{
  "success": true,
  "message": "Supplier return RET-0012 created.",
  "data": {
    "success": true,
    "message": "Supplier return RET-0012 created.",
    "ReturnId": 12,
    "ReturnNumber": "RET-0012",
    "RemainingBatchQuantity": 0
  }
}
```

### Example Response — 422 Reason missing

Request body:

```json
{
  "batchId": 7,
  "quantity": 30
}
```

```json
{
  "success": false,
  "message": "Validation failed.",
  "errors": [
    {
      "field": "reason",
      "message": "\"reason\" is required"
    }
  ]
}
```

---

# 5 — Update supplier return status

**Method:** `PATCH`

```text
http://10.10.10.86:5000/api/v1/pharmacy-expiry/returns/:id/status
```

"Mark sent" (Pending -> Dispatched) and "Supplier accepted" (Dispatched -> Accepted). notes optional (max 500).

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Body

```json
{
  "status": "Dispatched",
  "notes": "Sent with courier, AWB 55123"
}
```

### Example Response — 200 OK

```json
{
  "success": true,
  "message": "RET-0012 marked as Dispatched.",
  "data": {
    "success": true,
    "message": "RET-0012 marked as Dispatched."
  }
}
```

### Example Response — 409 Invalid status change

Request body:

```json
{
  "status": "Dispatched"
}
```

```json
{
  "success": false,
  "message": "Invalid status transition from Accepted to Dispatched."
}
```

---
