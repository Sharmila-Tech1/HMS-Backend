# CareSphere HIMS — Supplier APIs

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

Both APIs need a **Pharmacist, Admin or SuperAdmin** token:

```text
Authorization: Bearer <pharmacist_token>
```

Every response has the same shape:

```json
{
  "success": true,
  "message": "OK",
  "data": { }
}
```

Errors:

```json
{
  "success": false,
  "message": "Reason shown to the user",
  "errors": [ { "field": "phone", "message": "phone must be 7-20 digits (+, -, spaces and brackets allowed)." } ]
}
```

| Status | Meaning |
|---|---|
| 401 | No token / expired token (axios interceptor already redirects to /login) |
| 403 | Wrong role or inactive account |
| 409 | A supplier with the same **name or phone** already exists |
| 422 | Validation failed — `errors[]` lists each field |
| 400 | Other business rule from the database |

Notes:

- A supplier is always sent back to other APIs by **id** (`supplierId`), never by name — take `SupplierId` from API 1 or from API 2's response.
- `status` on API 1 filters on the supplier's active flag: `All` (default), `Active`, `Inactive`.
- Blank query params (e.g. an empty search box) are ignored.

---

# 1 — Get suppliers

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

# 2 — Add new supplier

**Method:** `POST`

```text
http://10.10.10.86:5000/api/v1/pharmacy-inventory/suppliers
```

"+ Add new" in the Supplier dropdown. After a 201, reload API 1 and select the returned `SupplierId` in the form.

### Headers

```text
Authorization: Bearer <pharmacist_token>
Content-Type: application/json
```

### Body

| Field | Required | Rules |
|---|---|---|
| `supplierName` | yes | max 150 |
| `phone` | yes | 7–20 characters; digits, `+`, `-`, spaces and brackets |
| `contactPerson` | no | max 100 |
| `email` | no | valid email, max 150 |
| `address` | no | max 500 |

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

The same phone on a **different** supplier name also returns 409 — show the message as it is.

### Example Response — 422 Validation failed

Request body:

```json
{
  "supplierName": "Medline Distributors",
  "phone": "abc",
  "email": "not-an-email"
}
```

```json
{
  "success": false,
  "message": "Validation failed.",
  "errors": [
    {
      "field": "phone",
      "message": "phone must be 7-20 digits (+, -, spaces and brackets allowed)."
    },
    {
      "field": "email",
      "message": "\"email\" must be a valid email"
    }
  ]
}
```

---
