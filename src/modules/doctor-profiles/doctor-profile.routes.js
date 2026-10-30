const { Router } = require("express");
const controller = require("./doctor-profile.controller");
const { requireTokenRole } = require("../../middleware/auth.middleware");
const { pageable } = require("../../utils/paginate");
const { validate } = require("../../middleware/validation.middleware");
const { keyParamSchema } = require("../../utils/lookup");

const { updateSchema } = controller.schemas;
const validKey = validate(keyParamSchema, { source: "params" });

// Every doctor profile SP is SuperAdmin-only. :key = DoctorId or username.
// Doctors are created by POST /doctor-auth/register (account + profile in one call), so there is no POST here.
const router = Router();
router.use(requireTokenRole("SuperAdmin"));

router.get("/", pageable, controller.list);
router.get("/:key", validKey, controller.getOne);
router.put("/:key", validKey, validate(updateSchema), controller.update);
router.delete("/:key", validKey, controller.remove);

module.exports = router;
