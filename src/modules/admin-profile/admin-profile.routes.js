const { Router } = require("express");
const controller = require("./admin-profile.controller");
const { requireTokenRole } = require("../../middleware/auth.middleware");
const { pageable } = require("../../utils/paginate");
const { validate } = require("../../middleware/validation.middleware");
const { keyParamSchema } = require("../../utils/lookup");

const validKey = validate(keyParamSchema, { source: "params" });
const adminOrSuper = requireTokenRole("Admin", "SuperAdmin");

const router = Router();

// sp_CreateAdminProfile only accepts Admin accounts; the view SPs also accept SuperAdmin.
router.post("/", requireTokenRole("Admin"), validate(controller.schemas.createSchema), controller.create);

// :key = numeric id or username
for (const [path, kind] of [["patients", "patient"], ["doctors", "doctor"]]) {
  router.get(`/${path}`, adminOrSuper, pageable, controller.listOf(kind));
  router.get(`/${path}/:key`, adminOrSuper, validKey, controller.getOneOf(kind));
}

// /superadmin/patients: list and /:key both return the complete profile.
const superAdminPatientsRouter = Router();
superAdminPatientsRouter.use(requireTokenRole("SuperAdmin"));
superAdminPatientsRouter.get("/", pageable, controller.listPatientsFull);
superAdminPatientsRouter.get("/:key", validKey, controller.getPatientFull);

module.exports = { router, superAdminPatientsRouter };
