const { Router } = require("express");
const controller = require("./prescriptions.controller");
const { requireTokenRole } = require("../../middleware/auth.middleware");
const { validate } = require("../../middleware/validation.middleware");

const { createSchema, updateSchema, idParamSchema, reasonSchema, listSchema, presetsSchema, medicinesSchema, patientListSchema, patientIdParamSchema } = controller.schemas;
const byId = validate(idParamSchema, { source: "params" });
const query = (schema) => validate(schema, { source: "query" });

// /doctor-prescriptions: the signed-in doctor's prescriptions. The doctor comes from the token; the procedures enforce who may see what.
const doctorRouter = Router();
doctorRouter.use(requireTokenRole("Doctor"));
doctorRouter.post("/", validate(createSchema), controller.create);
doctorRouter.get("/", query(listSchema), controller.list);
// fixed paths first, so "options", "presets" and "medicines" are never read as an :id
doctorRouter.get("/options", controller.options);
doctorRouter.get("/presets", query(presetsSchema), controller.presets);
doctorRouter.get("/medicines", query(medicinesSchema), controller.searchMedicines);
doctorRouter.get("/patients/:patientId/history", validate(patientIdParamSchema, { source: "params" }), query(patientListSchema), controller.patientHistory);
doctorRouter.get("/:id", byId, controller.getOne);
doctorRouter.put("/:id", byId, validate(updateSchema), controller.update);
doctorRouter.post("/:id/cancel", byId, validate(reasonSchema), controller.cancel);
doctorRouter.post("/:id/refill", byId, controller.refill);
doctorRouter.delete("/:id", byId, validate(reasonSchema), controller.remove);

// /patient-prescriptions: a patient reads only their own prescriptions.
const patientRouter = Router();
patientRouter.use(requireTokenRole("Patient"));
patientRouter.get("/", query(patientListSchema), controller.patientList);
patientRouter.get("/:id", byId, controller.patientGetOne);

module.exports = { doctorRouter, patientRouter };
