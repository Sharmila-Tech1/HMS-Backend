const { Router } = require("express");
const controller = require("./superadmin-profile.controller");
const { requireTokenRole } = require("../../middleware/auth.middleware");
const { validate } = require("../../middleware/validation.middleware");

// /superadmin/search: one search over users, patients, doctors, pharmacists, appointments.
// (The /superadmin-profile create/get/update routes were removed.)
const searchRouter = Router();
searchRouter.get("/", requireTokenRole("SuperAdmin"), validate(controller.schemas.searchSchema, { source: "query" }), controller.search);

module.exports = { searchRouter };
