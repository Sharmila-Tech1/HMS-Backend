const { Router } = require("express");
const controller = require("./superadmin-profile.controller");
const { requireTokenRole } = require("../../middleware/auth.middleware");
const { validate } = require("../../middleware/validation.middleware");

const router = Router();
router.use(requireTokenRole("SuperAdmin"));

router.post("/", validate(controller.schemas.createSchema), controller.create);
router.get("/", controller.get);
router.put("/", validate(controller.schemas.updateSchema), controller.update);

// /superadmin/search: one search over users, patients, doctors, pharmacists, appointments.
const searchRouter = Router();
searchRouter.get("/", requireTokenRole("SuperAdmin"), validate(controller.schemas.searchSchema, { source: "query" }), controller.search);

module.exports = { router, searchRouter };
