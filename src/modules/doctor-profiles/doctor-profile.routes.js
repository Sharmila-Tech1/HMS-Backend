const { Router } = require("express");
const multer = require("multer");
const { ApiError } = require("../../middleware/error.middleware");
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

// Profile picture: SuperAdmin and Admin for any doctor; a Doctor only for their own profile (checked in the service).
// One image in the form-data field "photo", max 5 MB, kept in memory until the service writes it to uploads/doctors.
const parsePhoto = (req, res, next) =>
  multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } }).single("photo")(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") return next(new ApiError(413, "Picture is larger than 5 MB."));
    return next(new ApiError(400, 'Send one picture in a form-data field named "photo".'));
  });
router.put("/:key/photo", requireTokenRole("SuperAdmin", "Admin", "Doctor"), validKey, parsePhoto, controller.uploadPhoto);

// /doctors: dropdown data for the SuperAdmin and Admin forms (patient registration, booking).
//   GET /doctors/departments                -> [{ DepartmentId, DepartmentName }, ...]
//   GET /doctors?departmentId=1             -> that department's doctors (no filter = all doctors)
const lookupRouter = Router();
lookupRouter.use(requireTokenRole("SuperAdmin", "Admin", "Patient")); // booking dropdowns
lookupRouter.get("/departments", controller.departments); // [{ DepartmentId, DepartmentName }] for departmentId in forms
lookupRouter.get("/", validate(controller.schemas.doctorsQuerySchema, { source: "query" }), controller.doctorsByDepartment);

module.exports = { router, lookupRouter };
