# CareSphere HIMS — Pharmacy Purchase Order APIs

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
| 409 | Conflict (invalid status change, batch number already exists) |
| 422 | Validation failed — `errors[]` lists each field |
| 400 | Other business rule from the database |


Notes:

- Dates are returned as ISO strings (`"2026-11-20T00:00:00.000Z"`) — use the first 10 characters for display.

- Dates sent in requests use `YYYY-MM-DD`.

- Status flow: **Pending Approval → Approved → Ordered → Partially Received → Received**. Cancelled is allowed any time before Received.

- **Pending Approval → Ordered** is also allowed directly, so an "Approve & order" button needs only one call to API 7.

- Approve / Ordered / Cancelled use API 7. Partially Received / Received are set only by receiving goods (API 8).

- Paging on the list (API 1) is **opt-in**: send `pageNumber` and `pageSize` to page it. With no `pageSize` (or `pageSize=0`) every matching row is returned, so a screen that needs the whole list can simply leave it out. Use `meta.totalRows` for the pager and `meta.totalOrders` for the "all orders" tile.

- Supplier and medicines are sent by **id** — get them from API 3 (medicine picker: SupplierId, PurchasePrice, SuggestedQty).

- Receiving uses `PurchaseOrderItemId` and `DueQty` from API 6.

- Receiving creates the batches and stock, so Inventory shows the new stock straight away.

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

# 2 — List purchase orders

**Method:** `GET`

```text
http://10.10.10.86:5000/api/v1/pharmacy-purchase-orders
```

Purchase Orders table, newest first. search matches PO number or supplier name. status: Pending Approval | Approved | Ordered | Partially Received | Received | Cancelled. supplierId filters to one supplier. receivableOnly=true returns only Ordered + Partially Received (use it on the Goods Received page). Paging is opt-in: send pageNumber + pageSize to page the list. With no pageSize (or pageSize=0) every matching row is returned, which is what the Goods Received queue and the supplier drawer need. meta.totalRows = rows matching the filters (use it for the pager), meta.totalOrders = all POs ignoring filters (null when the filtered list is empty).

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Query Params (all optional)

```text
?search=&status=&receivableOnly=false&supplierId=&pageNumber=1&pageSize=25
```

### Example Response — 200 OK

```json
{
  "success": true,
  "message": "2 purchase order(s) found.",
  "data": [
    {
      "PurchaseOrderId": 3,
      "PoNumber": "PO-1003",
      "SupplierId": 2,
      "SupplierName": "Cipla Ltd.",
      "OrderDate": "2026-10-28T00:00:00.000Z",
      "ExpectedDelivery": "2026-11-05T00:00:00.000Z",
      "ItemCount": 2,
      "TotalAmount": 3640,
      "Status": "Pending Approval"
    },
    {
      "PurchaseOrderId": 1,
      "PoNumber": "PO-1001",
      "SupplierId": 2,
      "SupplierName": "Cipla Ltd.",
      "OrderDate": "2026-10-20T00:00:00.000Z",
      "ExpectedDelivery": "2026-10-30T00:00:00.000Z",
      "ItemCount": 1,
      "TotalAmount": 2800,
      "Status": "Partially Received"
    }
  ],
  "meta": {
    "pageNumber": 1,
    "pageSize": 25,
    "count": 2,
    "totalRows": 2,
    "totalOrders": 6
  }
}
```

---

# 3 — Get medicines for a new PO

**Method:** `GET`

```text
http://10.10.10.86:5000/api/v1/pharmacy-purchase-orders/medicines
```

Medicine picker in Create Purchase Order: each active medicine with its usual supplier, last buying price (prefill unitCost), available stock, quantity already on order, and a suggested quantity.

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Example Response — 200 OK

```json
{
  "success": true,
  "message": "2 medicine(s) found.",
  "data": [
    {
      "MedicineId": 1,
      "MedicineName": "Augmentin 625",
      "Unit": "Tablet",
      "SupplierId": 2,
      "SupplierName": "Cipla Ltd.",
      "PurchasePrice": 14,
      "AvailableStock": 40,
      "ReorderLevel": 200,
      "OnOrderQty": 80,
      "SuggestedQty": 200
    },
    {
      "MedicineId": 2,
      "MedicineName": "Pan 40",
      "Unit": "Tablet",
      "SupplierId": 4,
      "SupplierName": "Sun Pharma",
      "PurchasePrice": 8.4,
      "AvailableStock": 520,
      "ReorderLevel": 100,
      "OnOrderQty": 0,
      "SuggestedQty": 100
    }
  ]
}
```

---

# 4 — Get recent receipts

**Method:** `GET`

```text
http://10.10.10.86:5000/api/v1/pharmacy-purchase-orders/recent-receipts
```

Recent goods receipts list on the Goods Received page. top: 1-100, default 8.

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Query Params (all optional)

```text
?top=8
```

### Example Response — 200 OK

```json
{
  "success": true,
  "message": "2 receipt(s) found.",
  "data": [
    {
      "RowId": 41,
      "MedicineName": "Augmentin 625",
      "Message": "Received 120 items against PO-1001",
      "CreatedAt": "2026-10-29T06:10:00.000Z"
    },
    {
      "RowId": 37,
      "MedicineName": "Pan 40",
      "Message": "Received 100 items against PO-0998",
      "CreatedAt": "2026-10-27T11:42:00.000Z"
    }
  ]
}
```

---

# 5 — Create purchase order

**Method:** `POST`

```text
http://10.10.10.86:5000/api/v1/pharmacy-purchase-orders
```

Create Purchase Order form. Required: supplierId, items (at least one; each medicineId once, quantity >= 1, unitCost > 0). expectedDelivery is optional (YYYY-MM-DD) - leave it out or send null for "not decided yet"; if sent it must be today or later. priority: Normal | Urgent | Low (default Normal). notes optional. New orders start as Pending Approval.

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Body

```json
{
  "supplierId": 2,
  "expectedDelivery": "2026-11-05",
  "priority": "Urgent",
  "notes": "Monthly restock",
  "items": [
    {
      "medicineId": 1,
      "quantity": 200,
      "unitCost": 14
    },
    {
      "medicineId": 2,
      "quantity": 100,
      "unitCost": 8.4
    }
  ]
}
```

### Example Response — 201 Created

```json
{
  "success": true,
  "message": "Purchase order PO-1003 created.",
  "data": {
    "success": true,
    "message": "Purchase order PO-1003 created.",
    "PurchaseOrderId": 3,
    "PoNumber": "PO-1003"
  }
}
```

### Example Response — 201 No expected delivery

Request body:

```json
{
  "supplierId": 2,
  "items": [
    {
      "medicineId": 1,
      "quantity": 200,
      "unitCost": 14
    },
    {
      "medicineId": 2,
      "quantity": 100,
      "unitCost": 8.4
    }
  ]
}
```

```json
{
  "success": true,
  "message": "Purchase order PO-1004 created.",
  "data": {
    "success": true,
    "message": "Purchase order PO-1004 created.",
    "PurchaseOrderId": 4,
    "PoNumber": "PO-1004"
  }
}
```

### Example Response — 422 Same medicine twice

Request body:

```json
{
  "supplierId": 2,
  "expectedDelivery": "2026-11-05",
  "priority": "Urgent",
  "notes": "Monthly restock",
  "items": [
    {
      "medicineId": 1,
      "quantity": 200,
      "unitCost": 14
    },
    {
      "medicineId": 1,
      "quantity": 50,
      "unitCost": 14
    }
  ]
}
```

```json
{
  "success": false,
  "message": "Validation failed.",
  "errors": [
    {
      "field": "items.1",
      "message": "A medicine can appear only once per purchase order."
    }
  ]
}
```

### Example Response — 400 Past delivery date

Request body:

```json
{
  "supplierId": 2,
  "expectedDelivery": "2026-10-01",
  "priority": "Urgent",
  "notes": "Monthly restock",
  "items": [
    {
      "medicineId": 1,
      "quantity": 200,
      "unitCost": 14
    },
    {
      "medicineId": 2,
      "quantity": 100,
      "unitCost": 8.4
    }
  ]
}
```

```json
{
  "success": false,
  "message": "ExpectedDelivery must be today or later."
}
```

---

# 6 — Get purchase order by id

**Method:** `GET`

```text
http://10.10.10.86:5000/api/v1/pharmacy-purchase-orders/:id
```

PO details drawer and the Goods Received form. items[] has OrderedQty, ReceivedQty and DueQty (still to receive); send PurchaseOrderItemId back when receiving.

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Example Response — 200 OK

```json
{
  "success": true,
  "message": "OK",
  "data": {
    "PurchaseOrderId": 1,
    "PoNumber": "PO-1001",
    "SupplierId": 2,
    "SupplierName": "Cipla Ltd.",
    "Status": "Partially Received",
    "Priority": "Normal",
    "OrderDate": "2026-10-20T00:00:00.000Z",
    "ExpectedDelivery": "2026-10-30T00:00:00.000Z",
    "Notes": "Monthly restock",
    "TotalAmount": 3640,
    "items": [
      {
        "PurchaseOrderItemId": 7,
        "MedicineId": 1,
        "MedicineName": "Augmentin 625",
        "Unit": "Tablet",
        "OrderedQty": 200,
        "ReceivedQty": 80,
        "DueQty": 120,
        "UnitCost": 14,
        "Subtotal": 2800
      },
      {
        "PurchaseOrderItemId": 8,
        "MedicineId": 2,
        "MedicineName": "Pan 40",
        "Unit": "Tablet",
        "OrderedQty": 100,
        "ReceivedQty": 0,
        "DueQty": 100,
        "UnitCost": 8.4,
        "Subtotal": 840
      }
    ]
  }
}
```

### Example Response — 404 Not found

```json
{
  "success": false,
  "message": "Purchase order not found."
}
```

---

# 7 — Update purchase order status

**Method:** `PATCH`

```text
http://10.10.10.86:5000/api/v1/pharmacy-purchase-orders/:id/status
```

Approve / Mark as ordered / Cancel buttons. status: Approved (from Pending Approval) | Ordered (from Pending Approval or Approved) | Cancelled (any time before Received). Pending Approval -> Ordered is allowed in one request, so the page's "Approve & order" button needs only one call. Partially Received and Received are set by Receive goods, never here.

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Body

```json
{
  "status": "Approved"
}
```

### Example Response — 200 OK

```json
{
  "success": true,
  "message": "PO-1003 marked as Approved.",
  "data": {
    "success": true,
    "message": "PO-1003 marked as Approved.",
    "NewStatus": "Approved"
  }
}
```

### Example Response — 409 Invalid status change

```json
{
  "success": false,
  "message": "Cannot change status from Ordered to Approved."
}
```

---

# 8 — Receive goods

**Method:** `POST`

```text
http://10.10.10.86:5000/api/v1/pharmacy-purchase-orders/:id/receive
```

Goods Received form: one line per PO item. quantity 0 = not arrived yet (send just purchaseOrderItemId + quantity). A line with quantity > 0 needs batchNumber (new, unique), expiryDate (YYYY-MM-DD, after today) and purchasePrice > 0, and quantity can't be more than DueQty. Creates the batches and stock; NewStatus is Partially Received or Received.

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Body

```json
{
  "lines": [
    {
      "purchaseOrderItemId": 7,
      "quantity": 120,
      "batchNumber": "AUG-2611",
      "expiryDate": "2027-12-31",
      "purchasePrice": 14
    },
    {
      "purchaseOrderItemId": 8,
      "quantity": 0
    }
  ]
}
```

### Example Response — 200 OK

```json
{
  "success": true,
  "message": "Goods received against PO-1001 - 1 item added to stock",
  "data": {
    "success": true,
    "message": "Goods received against PO-1001 - 1 item added to stock",
    "NewStatus": "Received"
  }
}
```

### Example Response — 422 Missing batch details

Request body:

```json
{
  "lines": [
    {
      "purchaseOrderItemId": 7,
      "quantity": 120
    }
  ]
}
```

```json
{
  "success": false,
  "message": "Validation failed.",
  "errors": [
    {
      "field": "lines.0.batchNumber",
      "message": "\"lines[0].batchNumber\" is required"
    },
    {
      "field": "lines.0.expiryDate",
      "message": "\"lines[0].expiryDate\" is required"
    },
    {
      "field": "lines.0.purchasePrice",
      "message": "\"lines[0].purchasePrice\" is required"
    }
  ]
}
```

### Example Response — 409 Batch already exists

```json
{
  "success": false,
  "message": "One or more batch numbers already exist."
}
```

---
