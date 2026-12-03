# CareSphere HIMS — Pharmacy Inventory APIs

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
| 409 | Conflict (duplicate medicine / batch, not enough stock) |
| 422 | Validation failed — `errors[]` lists each field |
| 400 | Other business rule from the database |


Notes:

- Dates are returned as ISO strings (`"2026-11-20T00:00:00.000Z"`) — use the first 10 characters for display.

- Dates sent in requests use `YYYY-MM-DD`.

- Category and supplier are sent by **id** (`categoryId`, `supplierId`) — fill the dropdowns from APIs 2 and 3.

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

# 2 — Get medicine categories

**Method:** `GET`

```text
http://10.10.10.86:5000/api/v1/pharmacy-inventory/categories
```

Category dropdown for filters and the Add Medicine form. Send `CategoryId` back as `categoryId`. includeInactive=true also returns disabled categories.

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Query Params (all optional)

```text
?includeInactive=false
```

### Example Response — 200 OK

```json
{
  "success": true,
  "message": "2 category(ies) found.",
  "data": [
    {
      "CategoryId": 1,
      "CategoryName": "Analgesic",
      "Description": "Pain relief",
      "IsActive": true,
      "Message": "Medicine categories retrieved successfully."
    },
    {
      "CategoryId": 3,
      "CategoryName": "Antibiotic",
      "Description": "Bacterial infections",
      "IsActive": true,
      "Message": "Medicine categories retrieved successfully."
    }
  ]
}
```

---

# 3 — Get suppliers

**Method:** `GET`

```text
http://10.10.10.86:5000/api/v1/pharmacy-inventory/suppliers
```

Supplier dropdown and the Suppliers list. `search` matches name, contact person, phone or email. `status`: All (default) | Active | Inactive - filters on the supplier's is_active flag. Each row also carries `IsActive`, `MedicinesSupplied`, `OpenOrders` (purchase orders not yet Received/Cancelled) and `LastOrderDate` (null if never ordered). Send `SupplierId` back as `supplierId`.

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Query Params (all optional)

```text
?search=&status=All
```

### Example Response — 200 OK

```json
{
  "success": true,
  "message": "2 supplier(s) found.",
  "data": [
    {
      "SupplierId": 2,
      "SupplierName": "Cipla Ltd.",
      "ContactPerson": "R. Mehta",
      "Phone": "9876500011",
      "Email": "orders@cipla.example",
      "Address": "Mumbai",
      "IsActive": true,
      "MedicinesSupplied": 18,
      "OpenOrders": 2,
      "LastOrderDate": "2026-10-28T00:00:00.000Z",
      "Message": "Suppliers retrieved successfully."
    },
    {
      "SupplierId": 4,
      "SupplierName": "Sun Pharma",
      "ContactPerson": "A. Iyer",
      "Phone": "9876500022",
      "Email": "supply@sunpharma.example",
      "Address": "Hyderabad",
      "IsActive": true,
      "MedicinesSupplied": 7,
      "OpenOrders": 0,
      "LastOrderDate": null,
      "Message": "Suppliers retrieved successfully."
    }
  ]
}
```

---

# 4 — Get storage locations

**Method:** `GET`

```text
http://10.10.10.86:5000/api/v1/pharmacy-inventory/storage-locations
```

Distinct locations already in use (Location filter + the datalist on Add Medicine).

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Example Response — 200 OK

```json
{
  "success": true,
  "message": "3 storage location(s) found.",
  "data": [
    {
      "StorageLocation": "Rack A1"
    },
    {
      "StorageLocation": "Rack B2"
    },
    {
      "StorageLocation": "Cold Room 1"
    }
  ]
}
```

---

# 5 — Get inventory summary

**Method:** `GET`

```text
http://10.10.10.86:5000/api/v1/pharmacy-inventory/summary
```

The four stat cards at the top of the Inventory page.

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
    "total_medicines": 48,
    "low_stock": 6,
    "expiring_soon": 4,
    "critical_stock": 2
  }
}
```

---

# 6 — List medicines

**Method:** `GET`

```text
http://10.10.10.86:5000/api/v1/pharmacy-inventory/medicines
```

Inventory table. Empty params are ignored. status: In Stock | Low Stock | Critical | Out of Stock | Expiring Soon | Expired. sortBy: name | stock | expiry | status. sortDir: asc | desc. Paging is opt-in: send pageNumber + pageSize to page the list; with no pageSize (or pageSize=0) every matching row is returned (Export CSV). Use meta.totalRows for the pager.

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Query Params (all optional)

```text
?search=&categoryId=&supplierId=&storageLocation=&status=&sortBy=name&sortDir=asc&pageNumber=1&pageSize=25
```

### Example Response — 200 OK

```json
{
  "success": true,
  "message": "48 medicine(s) found.",
  "data": [
    {
      "id": 1,
      "medicine_name": "Paracetamol 500mg",
      "generic_name": "Paracetamol",
      "strength": "500mg",
      "dosage_form": "Tablet",
      "unit": "Tablet",
      "category_name": "Analgesic",
      "supplier_name": "Cipla Ltd.",
      "storage_location": "Rack A1",
      "reorder_level": 200,
      "dispensing_rule": "Unit",
      "pack_size": null,
      "selling_price": 2.5,
      "usable_stock": 1450,
      "nearest_expiry": "2027-03-31T00:00:00.000Z",
      "stock_level": "Healthy",
      "status": "In Stock"
    },
    {
      "id": 2,
      "medicine_name": "Amoxicillin 250mg",
      "generic_name": "Amoxicillin",
      "strength": "250mg",
      "dosage_form": "Capsule",
      "unit": "Capsule",
      "category_name": "Antibiotic",
      "supplier_name": "Sun Pharma",
      "storage_location": "Rack B2",
      "reorder_level": 100,
      "dispensing_rule": "Pack",
      "pack_size": 10,
      "selling_price": 8,
      "usable_stock": 80,
      "nearest_expiry": "2026-11-20T00:00:00.000Z",
      "stock_level": "Low",
      "status": "Expiring Soon"
    }
  ],
  "meta": {
    "pageNumber": 1,
    "pageSize": 25,
    "totalRows": 48
  }
}
```

---

# 7 — Get medicine by id

**Method:** `GET`

```text
http://10.10.10.86:5000/api/v1/pharmacy-inventory/medicines/:id
```

Medicine drawer: overview fields + `batches` (earliest expiry first; use batch_id in Adjust Stock) + `onOrder` (open purchase orders).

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
    "id": 2,
    "medicine_name": "Amoxicillin 250mg",
    "generic_name": "Amoxicillin",
    "strength": "250mg",
    "dosage_form": "Capsule",
    "unit": "Capsule",
    "category_name": "Antibiotic",
    "supplier_name": "Sun Pharma",
    "storage_location": "Rack B2",
    "reorder_level": 100,
    "dispensing_rule": "Pack",
    "pack_size": 10,
    "selling_price": 8,
    "usable_stock": 80,
    "nearest_expiry": "2026-11-20T00:00:00.000Z",
    "stock_level": "Low",
    "status": "Expiring Soon",
    "category_id": 3,
    "supplier_id": 4,
    "purchase_price": 5.5,
    "total_batches": 2,
    "last_updated": "2026-10-22T10:15:00.000Z",
    "batches": [
      {
        "batch_id": 7,
        "batch_number": "AMX-2611",
        "expiry_date": "2026-11-20T00:00:00.000Z",
        "quantity": 30,
        "purchase_price": 5.5,
        "supplier_name": "Sun Pharma",
        "batch_status": "Expiring Soon"
      },
      {
        "batch_id": 9,
        "batch_number": "AMX-2705",
        "expiry_date": "2027-05-31T00:00:00.000Z",
        "quantity": 50,
        "purchase_price": 5.6,
        "supplier_name": "Sun Pharma",
        "batch_status": "Active"
      }
    ],
    "onOrder": [
      {
        "purchase_order_id": 15,
        "po_number": "PO-2026-015",
        "quantity_due": 200
      }
    ]
  }
}
```

### Example Response — 404 Not found

```json
{
  "success": false,
  "message": "Medicine not found."
}
```

---

# 8 — Add medicine

**Method:** `POST`

```text
http://10.10.10.86:5000/api/v1/pharmacy-inventory/medicines
```

Add New Medicine form. Required: categoryId, medicineName, strength, unit, supplierId, storageLocation, reorderLevel, purchasePrice, sellingPrice. batchNumber + expiryDate (YYYY-MM-DD, after today) required when openingStock > 0. dispensingRule Pack needs packSize >= 2 and openingStock a multiple of it. Strength is appended to the name unless already in it.

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Body

```json
{
  "categoryId": 3,
  "medicineName": "Montelukast",
  "genericName": null,
  "strength": "10mg",
  "dosageForm": "Tablet",
  "unit": "Tablet",
  "openingStock": 100,
  "batchNumber": "MTK-2601",
  "expiryDate": "2027-12-31",
  "supplierId": 2,
  "storageLocation": "Rack D3",
  "reorderLevel": 20,
  "dispensingRule": "Unit",
  "packSize": null,
  "purchasePrice": 4.5,
  "sellingPrice": 6
}
```

### Example Response — 201 Created

```json
{
  "success": true,
  "message": "Montelukast 10mg added to inventory.",
  "data": {
    "success": true,
    "message": "Montelukast 10mg added to inventory.",
    "id": 10,
    "MedicineId": 10,
    "BatchId": 21
  }
}
```

### Example Response — 409 Duplicate

Request body:

```json
{
  "categoryId": 3,
  "medicineName": "Montelukast",
  "strength": "10mg",
  "unit": "Tablet",
  "openingStock": 100,
  "batchNumber": "MTK-2601",
  "expiryDate": "2027-12-31",
  "supplierId": 2,
  "storageLocation": "Rack D3",
  "reorderLevel": 20,
  "purchasePrice": 4.5,
  "sellingPrice": 6
}
```

```json
{
  "success": false,
  "message": "Montelukast 10mg is already in inventory."
}
```

### Example Response — 422 Validation failed

Request body:

```json
{
  "categoryId": 3,
  "medicineName": "Montelukast",
  "strength": "10mg",
  "unit": "Tablet",
  "openingStock": 100,
  "supplierId": 2,
  "storageLocation": "Rack D3",
  "reorderLevel": 20,
  "purchasePrice": 4.5,
  "sellingPrice": 6
}
```

```json
{
  "success": false,
  "message": "Validation failed.",
  "errors": [
    {
      "field": "batchNumber",
      "message": "\"batchNumber\" is required"
    },
    {
      "field": "expiryDate",
      "message": "\"expiryDate\" is required"
    }
  ]
}
```

---

# 9 — Update medicine

**Method:** `PUT`

```text
http://10.10.10.86:5000/api/v1/pharmacy-inventory/medicines/:id
```

Edit Medicine form. Every field is optional; omitted or null keeps the current value.

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Body

```json
{
  "purchasePrice": 5.75,
  "sellingPrice": 8.5,
  "supplierId": 4,
  "reorderLevel": 120,
  "dispensingRule": "Pack",
  "packSize": 10,
  "storageLocation": "Rack B2"
}
```

### Example Response — 200 OK

```json
{
  "success": true,
  "message": "Medicine details updated.",
  "data": {
    "success": true,
    "message": "Medicine details updated.",
    "id": 2,
    "MedicineId": 2
  }
}
```

---

# 10 — Adjust stock

**Method:** `POST`

```text
http://10.10.10.86:5000/api/v1/pharmacy-inventory/medicines/:id/adjust-stock
```

Adjust Stock dialog. adjustmentType: Damaged | Expired | Lost | Returned | Correction. Only Correction can add stock (positive quantity) or remove it (negative); the others always remove `quantity`. reason is required whenever stock goes down.

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Body

```json
{
  "batchId": 7,
  "adjustmentType": "Damaged",
  "quantity": 5,
  "reason": "Broken blister strips",
  "notes": "Found during shelf check"
}
```

### Example Response — 200 OK

```json
{
  "success": true,
  "message": "Stock updated successfully.",
  "data": {
    "success": true,
    "message": "Stock updated successfully.",
    "id": 31,
    "StockMovementId": 31,
    "MedicineId": 2,
    "BatchId": 7,
    "QuantityChanged": -5,
    "AvailableStock": 25
  }
}
```

### Example Response — 409 Not enough stock

Request body:

```json
{
  "batchId": 7,
  "adjustmentType": "Lost",
  "quantity": 50,
  "reason": "Missing from rack"
}
```

```json
{
  "success": false,
  "message": "Batch AMX-2611 has only 30 units - cannot remove 50."
}
```

---

# 11 — Get batches

**Method:** `GET`

```text
http://10.10.10.86:5000/api/v1/pharmacy-inventory/batches
```

Expiry Tracking page / batch lists. expiryStatus: ALL | EXPIRED | EXPIRING | VALID. EXPIRING = within expiryWithinDays.

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Query Params (all optional)

```text
?medicineId=&search=&expiryStatus=EXPIRING&expiryWithinDays=30&includeZeroStock=true
```

### Example Response — 200 OK

```json
{
  "success": true,
  "message": "1 batch(es) found.",
  "data": [
    {
      "BatchId": 7,
      "MedicineId": 2,
      "MedicineName": "Amoxicillin 250mg",
      "SupplierId": 4,
      "SupplierName": "Sun Pharma",
      "PurchaseOrderItemId": null,
      "BatchNumber": "AMX-2611",
      "ManufactureDate": "2025-11-20T00:00:00.000Z",
      "ExpiryDate": "2026-11-20T00:00:00.000Z",
      "BatchQuantity": 30,
      "AvailableStock": 30,
      "ReorderLevel": 100,
      "ExpiryStatus": "Expiring",
      "Message": "Medicine batches retrieved successfully."
    }
  ]
}
```

---

# 12 — Get stock movements

**Method:** `GET`

```text
http://10.10.10.86:5000/api/v1/pharmacy-inventory/stock-movements
```

Stock Movement History (drawer tab + Stock Movements page). movementType: Purchase | Dispense | Return | Adjustment; show `display_type` in the UI. Newest first.

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Query Params (all optional)

```text
?medicineId=2&batchId=&movementType=&fromDate=2026-10-01&toDate=2026-10-31&topN=500
```

### Example Response — 200 OK

```json
{
  "success": true,
  "message": "2 stock movement(s) found.",
  "data": [
    {
      "created_at": "2026-10-22T10:15:00.000Z",
      "movement_type": "Adjustment",
      "display_type": "Damaged",
      "note": "Damaged: Broken blister strips",
      "reason": "Damaged: Broken blister strips",
      "movement_quantity": -5,
      "batch_number": "AMX-2611",
      "notes": "Found during shelf check",
      "performed_by": "pharm3",
      "movement_id": 31,
      "medicine_id": 2,
      "batch_id": 7
    },
    {
      "created_at": "2026-10-01T09:00:00.000Z",
      "movement_type": "Purchase",
      "display_type": "Received",
      "note": "PO-2026-011",
      "reason": "PO-2026-011",
      "movement_quantity": 50,
      "batch_number": "AMX-2705",
      "notes": null,
      "performed_by": "pharm3",
      "movement_id": 24,
      "medicine_id": 2,
      "batch_id": 9
    }
  ]
}
```

---

# 13 — Log pharmacy activity

**Method:** `POST`

```text
http://10.10.10.86:5000/api/v1/pharmacy-inventory/activity
```

Only for activity the save APIs don't log themselves. Add / Update / Adjust Stock already write their audit entry, so don't call this after them. activityType: prescription_received | dispensed | stock_adjusted | received | medicine_created | po_created | returned | expiry_alert | transfer | medicine_updated | prescription_status.

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Body

```json
{
  "activityType": "expiry_alert",
  "message": "Amoxicillin 250mg batch AMX-2611 expires in 23 days",
  "module": "Pharmacy",
  "tableName": "medicine_batches",
  "recordId": "7",
  "oldValue": null,
  "newValue": {
    "daysLeft": 23
  }
}
```

### Example Response — 201 Created

```json
{
  "success": true,
  "message": "Activity logged.",
  "data": null
}
```

---

# 14 — Add new category

**Method:** `POST`

```text
http://10.10.10.86:5000/api/v1/pharmacy-inventory/categories
```

"+ Add new" in the Category dropdown of Add Medicine. categoryName required (max 100), description optional (max 500). Returns the new CategoryId - select it in the form. Procedure: sp_CreateMedicineCategory.

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Body

```json
{
  "categoryName": "Antihistamine",
  "description": "Allergy relief"
}
```

### Example Response — 201 Created

```json
{
  "success": true,
  "message": "Medicine category created successfully.",
  "data": {
    "CategoryId": 7,
    "CategoryName": "Antihistamine",
    "Message": "Medicine category created successfully."
  }
}
```

### Example Response — 409 Already exists

Request body:

```json
{
  "categoryName": "antihistamine"
}
```

```json
{
  "success": false,
  "message": "Medicine category already exists."
}
```

---

# 15 — Add new supplier

**Method:** `POST`

```text
http://10.10.10.86:5000/api/v1/pharmacy-inventory/suppliers
```

"+ Add new" in the Supplier dropdown of Add Medicine. supplierName (max 150) and phone (7-20 digits; + - spaces brackets allowed) required; contactPerson (max 100), email (max 150), address (max 500) optional. Returns the new SupplierId - select it in the form. 409 when a supplier with the same name OR phone exists. Procedure: sp_CreateSupplier.

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Body

```json
{
  "supplierName": "Medline Distributors",
  "phone": "9876543210",
  "contactPerson": "R. Rao",
  "email": "orders@medline.in",
  "address": "Hyderabad"
}
```

### Example Response — 201 Created

```json
{
  "success": true,
  "message": "Supplier created successfully.",
  "data": {
    "success": true,
    "message": "Supplier created successfully.",
    "SupplierId": 9
  }
}
```

### Example Response — 409 Already exists

Request body:

```json
{
  "supplierName": "Medline Distributors",
  "phone": "9876543210"
}
```

```json
{
  "success": false,
  "message": "Supplier with the same name or phone already exists."
}
```

---

# 16 — Add new dosage form

**Method:** `POST`

```text
http://10.10.10.86:5000/api/v1/pharmacy-inventory/dosage-forms
```

"+ Add new form" in the Form dropdown of Add Medicine. dosageForm required: letters, spaces, brackets and hyphens only, max 30 (e.g. Spray). Procedure: sp_CreateDosageForm.

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Body

```json
{
  "dosageForm": "Spray"
}
```

### Example Response — 201 Created

```json
{
  "success": true,
  "message": "Dosage form created successfully.",
  "data": {
    "DosageFormId": 9,
    "DosageForm": "Spray",
    "Message": "Dosage form created successfully."
  }
}
```

### Example Response — 409 Already exists

```json
{
  "success": false,
  "message": "Dosage form already exists."
}
```

---

# 17 — Get dosage forms

**Method:** `GET`

```text
http://10.10.10.86:5000/api/v1/pharmacy-inventory/dosage-forms
```

Active dosage forms (medicine_dosage_forms table) for the Form dropdown. Procedure: sp_GetDosageForms.

### Headers

```text
Authorization: Bearer <pharmacist_token>
```

### Example Response — 200 OK

```json
{
  "success": true,
  "message": "3 dosage form(s) found.",
  "data": [
    {
      "DosageFormId": 2,
      "DosageForm": "Capsule"
    },
    {
      "DosageFormId": 5,
      "DosageForm": "Syrup"
    },
    {
      "DosageFormId": 1,
      "DosageForm": "Tablet"
    }
  ]
}
```

---
