# CareSphere HIMS — Pharmacy Stock Alerts APIs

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
| 409 | Conflict (not used here) |
| 422 | Validation failed — `errors[]` lists each field |
| 400 | Other business rule from the database |


Notes:

- Dates are returned as ISO strings (`"2026-11-20T00:00:00.000Z"`) — use the first 10 characters for display.

- Dates sent in requests use `YYYY-MM-DD`.

- Groups on the page come from `Severity`: **Critical** (out of stock, expired stock), **Warning** (expiring soon, low stock), **Information** (open purchase orders). `meta` has the counts.

- Each medicine gets one alert - its most urgent: OUT_OF_STOCK > EXPIRED > EXPIRING_SOON > LOW_STOCK.

- Review flow: "Mark Reviewed" = API 3 with `reviewed: true`; "Undo" = the same call with `reviewed: false`.

- Medicine alerts are identified by `medicineId`, purchase-order alerts by `purchaseOrderId`.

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

# 2 — Get stock alerts

**Method:** `GET`

```text
http://10.10.10.86:5000/api/v1/pharmacy-stock-alerts
```

Stock Alerts page. One alert per medicine (its most urgent: OUT_OF_STOCK > EXPIRED > EXPIRING_SOON > LOW_STOCK) plus one per Pending Approval / Ordered PO. Group by Severity: Critical | Warning | Information. Reviewed = already marked reviewed (show it greyed, at the bottom). CanCreatePO = show the reorder / Create PO button. type: ALL (default) | OUT_OF_STOCK | EXPIRED | EXPIRING_SOON | LOW_STOCK | PURCHASE_ORDER. search matches medicine / generic name, batch numbers, PO number, supplier. daysToExpiry (0-3650, default 30) = how far ahead counts as expiring soon. meta has the counts for the header and each group.

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Query Params (all optional)

```text
?type=ALL&search=&daysToExpiry=30
```

### Example Response — 200 OK

```json
{
  "success": true,
  "message": "5 active alert(s).",
  "data": [
    {
      "AlertType": "OUT_OF_STOCK",
      "Severity": "Critical",
      "MedicineId": 3,
      "MedicineName": "Azithromycin 500mg",
      "GenericName": "Azithromycin",
      "Strength": "500mg",
      "DosageForm": "Tablet",
      "Unit": "Tablet",
      "CategoryId": 3,
      "CategoryName": "Antibiotic",
      "AvailableQuantity": 0,
      "ReorderLevel": 50,
      "BatchNumber": null,
      "BatchQuantity": null,
      "ExpiryDate": null,
      "DaysToExpiry": null,
      "ExpiredBatchNumbers": null,
      "ExpiredQuantity": 0,
      "PurchaseOrderId": null,
      "PurchaseOrderNumber": null,
      "PurchaseOrderStatus": null,
      "SupplierName": null,
      "ItemCount": null,
      "CanCreatePO": true,
      "Reviewed": false,
      "AlertMessage": "Out of stock. Reorder level: 50."
    },
    {
      "AlertType": "EXPIRED",
      "Severity": "Critical",
      "MedicineId": 6,
      "MedicineName": "Cetirizine 10mg",
      "GenericName": "Cetirizine",
      "Strength": "10mg",
      "DosageForm": "Tablet",
      "Unit": "Tablet",
      "CategoryId": 4,
      "CategoryName": "Antihistamine",
      "AvailableQuantity": 300,
      "ReorderLevel": 100,
      "BatchNumber": null,
      "BatchQuantity": null,
      "ExpiryDate": null,
      "DaysToExpiry": null,
      "ExpiredBatchNumbers": "CTZ-2609 (Qty: 50)",
      "ExpiredQuantity": 50,
      "PurchaseOrderId": null,
      "PurchaseOrderNumber": null,
      "PurchaseOrderStatus": null,
      "SupplierName": null,
      "ItemCount": null,
      "CanCreatePO": false,
      "Reviewed": true,
      "AlertMessage": "Expired stock available. Expired quantity: 50."
    },
    {
      "AlertType": "EXPIRING_SOON",
      "Severity": "Warning",
      "MedicineId": 2,
      "MedicineName": "Amoxicillin 250mg",
      "GenericName": "Amoxicillin",
      "Strength": "250mg",
      "DosageForm": "Capsule",
      "Unit": "Capsule",
      "CategoryId": 3,
      "CategoryName": "Antibiotic",
      "AvailableQuantity": 80,
      "ReorderLevel": 100,
      "BatchNumber": "AMX-2611",
      "BatchQuantity": 30,
      "ExpiryDate": "2026-11-20T00:00:00.000Z",
      "DaysToExpiry": 7,
      "ExpiredBatchNumbers": null,
      "ExpiredQuantity": 0,
      "PurchaseOrderId": null,
      "PurchaseOrderNumber": null,
      "PurchaseOrderStatus": null,
      "SupplierName": null,
      "ItemCount": null,
      "CanCreatePO": true,
      "Reviewed": false,
      "AlertMessage": "Batch AMX-2611 expires in 7 day(s). Also below reorder level (80/100)."
    },
    {
      "AlertType": "LOW_STOCK",
      "Severity": "Warning",
      "MedicineId": 5,
      "MedicineName": "Paracetamol 500mg",
      "GenericName": "Paracetamol",
      "Strength": "500mg",
      "DosageForm": "Tablet",
      "Unit": "Tablet",
      "CategoryId": 1,
      "CategoryName": "Analgesic",
      "AvailableQuantity": 120,
      "ReorderLevel": 200,
      "BatchNumber": null,
      "BatchQuantity": null,
      "ExpiryDate": null,
      "DaysToExpiry": null,
      "ExpiredBatchNumbers": null,
      "ExpiredQuantity": 0,
      "PurchaseOrderId": null,
      "PurchaseOrderNumber": null,
      "PurchaseOrderStatus": null,
      "SupplierName": null,
      "ItemCount": null,
      "CanCreatePO": true,
      "Reviewed": false,
      "AlertMessage": "Low stock. Available: 120; reorder level: 200."
    },
    {
      "AlertType": "PURCHASE_ORDER",
      "Severity": "Information",
      "MedicineId": null,
      "MedicineName": null,
      "GenericName": null,
      "Strength": null,
      "DosageForm": null,
      "Unit": null,
      "CategoryId": null,
      "CategoryName": null,
      "AvailableQuantity": null,
      "ReorderLevel": null,
      "BatchNumber": null,
      "BatchQuantity": null,
      "ExpiryDate": null,
      "DaysToExpiry": null,
      "ExpiredBatchNumbers": null,
      "ExpiredQuantity": null,
      "PurchaseOrderId": 2,
      "PurchaseOrderNumber": "PO-1002",
      "PurchaseOrderStatus": "Ordered",
      "SupplierName": "Cipla Ltd.",
      "ItemCount": 2,
      "CanCreatePO": false,
      "Reviewed": false,
      "AlertMessage": "PO-1002 is Ordered. Supplier: Cipla Ltd.; Items: 2."
    }
  ],
  "meta": {
    "total": 5,
    "critical": 2,
    "warning": 2,
    "information": 1,
    "reviewed": 1
  }
}
```

### Example Response — 422 Invalid type

```json
{
  "success": false,
  "message": "Validation failed.",
  "errors": [
    {
      "field": "type",
      "message": "type must be one of: ALL, OUT_OF_STOCK, EXPIRED, EXPIRING_SOON, LOW_STOCK, PURCHASE_ORDER."
    }
  ]
}
```

---

# 3 — Mark alert reviewed / undo

**Method:** `PUT`

```text
http://10.10.10.86:5000/api/v1/pharmacy-stock-alerts/review
```

"Mark Reviewed" sends reviewed: true; its "Undo" sends the same alert with reviewed: false. alertType = the alert's AlertType. Send medicineId for medicine alerts, or purchaseOrderId for PURCHASE_ORDER alerts (never both). Repeating the same call is harmless and returns "already marked as reviewed" / "already unreviewed".

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Body

```json
{
  "alertType": "LOW_STOCK",
  "medicineId": 5,
  "reviewed": true
}
```

### Example Response — 200 OK

```json
{
  "success": true,
  "message": "Stock alert marked as reviewed.",
  "data": {
    "Status": true,
    "ReviewStatus": "Reviewed",
    "RowsAffected": 1,
    "AlertType": "LOW_STOCK",
    "MedicineId": 5,
    "PurchaseOrderId": null,
    "Message": "Stock alert marked as reviewed."
  }
}
```

### Example Response — 200 Undo (purchase order alert)

Request body:

```json
{
  "alertType": "PURCHASE_ORDER",
  "purchaseOrderId": 2,
  "reviewed": false
}
```

```json
{
  "success": true,
  "message": "Stock alert review has been undone.",
  "data": {
    "Status": true,
    "ReviewStatus": "Unreviewed",
    "RowsAffected": 1,
    "AlertType": "PURCHASE_ORDER",
    "MedicineId": null,
    "PurchaseOrderId": 2,
    "Message": "Stock alert review has been undone."
  }
}
```

### Example Response — 422 Wrong id for the alert type

Request body:

```json
{
  "alertType": "PURCHASE_ORDER",
  "medicineId": 5,
  "reviewed": true
}
```

```json
{
  "success": false,
  "message": "Validation failed.",
  "errors": [
    {
      "field": "medicineId",
      "message": "\"medicineId\" is not allowed"
    },
    {
      "field": "purchaseOrderId",
      "message": "\"purchaseOrderId\" is required"
    }
  ]
}
```

---
