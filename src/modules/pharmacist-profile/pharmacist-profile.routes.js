const { Router } = require("express");
const controller = require("./pharmacist-profile.controller");
const { requireTokenRole } = require("../../middleware/auth.middleware");
const { listable } = require("../../utils/paginate");
const { validate } = require("../../middleware/validation.middleware");

const { createSchema, registerSchema, superAdminUpdateSchema, ownUpdateSchema, idParamSchema } = controller.schemas;
const byId = validate(idParamSchema, { source: "params" });

// POST /pharmacist-auth/register: SuperAdmin registers a pharmacist (login account + profile, one call).
const registerRouter = Router();
registerRouter.post("/register", requireTokenRole("SuperAdmin"), validate(registerSchema), controller.register);

// /pharmacist-profile: the signed-in pharmacist views and updates their own profile.
const selfRouter = Router();
selfRouter.use(requireTokenRole("Pharmacist"));
selfRouter.get("/", controller.get);
selfRouter.put("/", validate(ownUpdateSchema), controller.updateOwn);

// /superadmin/pharmacists: SuperAdmin only. :id = PharmacistId
const superAdminRouter = Router();
superAdminRouter.use(requireTokenRole("SuperAdmin"));
superAdminRouter.get("/", listable, controller.list); // ?search= covers all pharmacists, before paging
superAdminRouter.put("/", validate(createSchema), controller.update); // body userId: name, phone, shift times
superAdminRouter.get("/:id", byId, controller.getById);
superAdminRouter.put("/:id", byId, validate(superAdminUpdateSchema), controller.updateById);

// /admin/pharmacists: Admin and SuperAdmin, read only (list and view). Changes stay with the SuperAdmin.
const adminRouter = Router();
adminRouter.use(requireTokenRole("Admin", "SuperAdmin"));
adminRouter.get("/", listable, controller.list);
adminRouter.get("/:id", byId, controller.getById);

module.exports = { registerRouter, selfRouter, superAdminRouter, adminRouter };
