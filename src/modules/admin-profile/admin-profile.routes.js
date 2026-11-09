const { Router } = require("express");
const Joi = require("joi");
const controller = require("./admin-profile.controller");
const { requireTokenRole } = require("../../middleware/auth.middleware");
const { listable, LIST_KEYS } = require("../../utils/paginate");
const { validate } = require("../../middleware/validation.middleware");
const { keyParamSchema } = require("../../utils/lookup");

const validKey = validate(keyParamSchema, { source: "params" });
const adminOrSuper = requireTokenRole("Admin", "SuperAdmin");

// Admin lists: 10 per page by default (same as the SuperAdmin screens), instead of the whole list when ?page/?pageSize are left out.
// ?search= / ?filter[...] still run over EVERY row before the page is cut, so a search finds patients beyond page 1.
const listableTenPerPage = validate(
  Joi.object({ ...LIST_KEYS, page: LIST_KEYS.page.default(1), pageSize: LIST_KEYS.pageSize.default(10) }),
  { source: "query" }
);

const router = Router();

// sp_CreateAdminProfile only accepts Admin accounts; the view SPs also accept SuperAdmin.
router.post("/", requireTokenRole("Admin"), validate(controller.schemas.createSchema), controller.create);
router.get("/", requireTokenRole("Admin"), controller.get);
router.put("/", requireTokenRole("Admin"), validate(controller.schemas.createSchema), controller.update); // same fields as create

// :key = numeric id or username
router.get("/patients", adminOrSuper, listableTenPerPage, controller.listPatientsFull);
router.get("/patients/:key", adminOrSuper, validKey, controller.getPatientFull);
router.get("/doctors", adminOrSuper, listableTenPerPage, controller.listOf("doctor"));
router.get("/doctors/:key", adminOrSuper, validKey, controller.getOneOf("doctor"));

// Staff edit a patient (Admin and SuperAdmin). Body = the complete patient form, as on PUT /patient-profile.
router.put("/patients/:key", adminOrSuper, validKey, validate(controller.schemas.updatePatientSchema), controller.updatePatient);

// /superadmin/patients: list and /:key both return the complete profile. Open to Admin too, so the Admin portal can show
// relative/allergy details and pre-fill the edit form. (The path keeps its old name.)
const superAdminPatientsRouter = Router();
superAdminPatientsRouter.use(adminOrSuper);
superAdminPatientsRouter.get("/", listable, controller.listPatientsFull);
superAdminPatientsRouter.get("/:key", validKey, controller.getPatientFull);

module.exports = { router, superAdminPatientsRouter };
