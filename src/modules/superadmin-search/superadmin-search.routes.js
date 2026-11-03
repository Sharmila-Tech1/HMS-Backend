const { Router } = require("express");
const Joi = require("joi");
const { requireTokenRole } = require("../../middleware/auth.middleware");
const { validate } = require("../../middleware/validation.middleware");
const { asyncHandler } = require("../../middleware/error.middleware");
const { success } = require("../../utils/response");
const { PAGE_KEYS, listPage } = require("../../utils/paginate");
const users = require("../superadmin-users/superadmin-users.service");
const adminViews = require("../admin-profile/admin-profile.service");
const doctors = require("../doctor-profiles/doctor-profile.service");
const pharmacists = require("../pharmacist-profile/pharmacist-profile.service");
const appointments = require("../superadmin-appointments/superadmin-appointments.service");

// GET /superadmin/search?search=ravi&page=1&pageSize=10  (SuperAdmin only)
// One call, five lists: users, patients, doctors, pharmacists, appointments. Each is searched over ALL its rows,
// then paged on its own, so every section has its own { data, meta } exactly like the single-list endpoints.
// No search = page 1 of everything (handy for a dashboard).
// ponytail: runs the 5 existing list procedures in parallel and searches in Node (utils/paginate.js), same ceiling as
// the single lists. Patients are the basic list rows (name, phone, email, MRN...), not the full-profile enrichment
// /superadmin/patients does on search, so that this call stays 5 queries instead of one per patient.
const querySchema = Joi.object({
  search: Joi.string().trim().max(100).empty(""),
  ...PAGE_KEYS,
});

const search = asyncHandler(async (req, res) => {
  const id = req.user.id;
  const [u, pa, d, ph, ap] = await Promise.all([
    users.list(id, { roleName: null, isActive: null }),
    adminViews.list("patient", id),
    doctors.list(),
    pharmacists.list(id),
    appointments.list(id, {}),
  ]);
  const page = (rows) => listPage(rows, req.query);
  const data = { users: page(u), patients: page(pa), doctors: page(d), pharmacists: page(ph), appointments: page(ap) };
  const total = Object.values(data).reduce((sum, s) => sum + s.meta.total, 0);
  return success(res, { data, message: `${total} result(s) found.` });
});

const router = Router();
router.get("/", requireTokenRole("SuperAdmin"), validate(querySchema, { source: "query" }), search);

module.exports = router;
