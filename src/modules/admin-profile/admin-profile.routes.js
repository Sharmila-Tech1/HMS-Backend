const { Router } = require("express");
const controller = require("./admin-profile.controller");
const { requireTokenRole } = require("../../middleware/auth.middleware");
const { listable } = require("../../utils/paginate");
const { validate } = require("../../middleware/validation.middleware");
const { keyParamSchema } = require("../../utils/lookup");

const validKey = validate(keyParamSchema, { source: "params" });
const adminOrSuper = requireTokenRole("Admin", "SuperAdmin");

const router = Router();

// sp_CreateAdminProfile only accepts Admin accounts; the view SPs also accept SuperAdmin.
router.post("/", requireTokenRole("Admin"), validate(controller.schemas.createSchema), controller.create);

// :key = numeric id or username
router.get("/patients", adminOrSuper, listable, controller.listPatientsFull);
router.get("/patients/:key", adminOrSuper, validKey, controller.getPatientFull);
router.get("/doctors", adminOrSuper, listable, controller.listOf("doctor"));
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
