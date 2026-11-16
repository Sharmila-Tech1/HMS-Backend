const { Router } = require("express");
const controller = require("./doctor-profile.controller");
const { requireTokenRole } = require("../../middleware/auth.middleware");
const { listable } = require("../../utils/paginate");
const { validate } = require("../../middleware/validation.middleware");
const { keyParamSchema } = require("../../utils/lookup");

const { updateSchema, createSchema } = controller.schemas;
const validKey = validate(keyParamSchema, { source: "params" });

// The list is available to Admin and SuperAdmin; individual profile access and changes are SuperAdmin-only.
// :key = DoctorId or username.
// New doctor (account + profile in one call): POST /doctor-auth/register. POST here only adds a profile to an existing Doctor-role user.
const router = Router();

router.get("/", requireTokenRole("Admin", "SuperAdmin"), listable, controller.list);
router.post("/", requireTokenRole("SuperAdmin"), validate(createSchema), controller.create);
router.get("/:key", requireTokenRole("SuperAdmin"), validKey, controller.getOne);
router.put("/:key", requireTokenRole("SuperAdmin"), validKey, validate(updateSchema), controller.update);
router.delete("/:key", requireTokenRole("SuperAdmin"), validKey, controller.remove);

// /doctors: dropdown data for the SuperAdmin and Admin forms (patient registration, booking).
//   GET /doctors/specializations            -> ["Cardiology", "Neurology", ...]
//   GET /doctors?specialization=Cardiology  -> that speciality's doctors (no filter = all doctors)
const lookupRouter = Router();
lookupRouter.use(requireTokenRole("SuperAdmin", "Admin", "Patient")); // booking dropdowns
lookupRouter.get("/specializations", controller.specializations);
lookupRouter.get("/departments", controller.departments); // [{ DepartmentId, DepartmentName }] for departmentId in forms
lookupRouter.get("/", validate(controller.schemas.doctorsQuerySchema, { source: "query" }), controller.doctorsBySpecialization);

module.exports = { router, lookupRouter };
