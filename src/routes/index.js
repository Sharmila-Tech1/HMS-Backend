const { Router } = require("express");
const { buildAccountRouter } = require("../modules/accounts/accounts.routes");

const router = Router();

// Logins backed by the users/user_roles/roles tables
router.use("/auth", require("../modules/auth/auth.routes"));

// Account register/login (sp_Create*Account / sp_Get*ForLogin)
router.use("/patient-auth", require("../modules/patient-registration/patient-registration.routes"), buildAccountRouter("Patient", { register: false }));
const doctorRegistration = require("../modules/doctor-registration/doctor-registration.routes");
router.use("/doctor-auth", doctorRegistration.registerRouter, buildAccountRouter("Doctor", { register: false }));
const pharmacist = require("../modules/pharmacist-profile/pharmacist-profile.routes");
router.use("/pharmacist-auth", pharmacist.registerRouter, buildAccountRouter("Pharmacist", { register: false }));

// Profiles
const { searchRouter } = require("../modules/superadmin-profile/superadmin-profile.routes");
router.use("/superadmin/users", require("../modules/superadmin-users/superadmin-users.routes"));
const adminProfile = require("../modules/admin-profile/admin-profile.routes");
router.use("/admin-profile", adminProfile.router);
router.use("/superadmin/patients", adminProfile.superAdminPatientsRouter);
const doctorProfiles = require("../modules/doctor-profiles/doctor-profile.routes");
router.use("/doctor-profiles", doctorProfiles.router);
router.use("/doctors", doctorProfiles.lookupRouter);
router.use("/doctor-profile", doctorRegistration.selfRouter);
router.use("/doctor-availability", require("../modules/doctor-availability/doctor-availability.routes"));
router.use("/patient-profile", require("../modules/patient-profile/patient-profile.routes"));

router.use("/pharmacist-profile", pharmacist.selfRouter);
router.use("/superadmin/pharmacists", pharmacist.superAdminRouter);
router.use("/admin/pharmacists", pharmacist.adminRouter);
// Pharmacy modules
router.use("/pharmacy-inventory", require("../modules/pharmacy-inventory/pharmacy-inventory.routes"));

router.use("/pharmacy-purchase-orders", require("../modules/pharmacy-purchase-orders/pharmacy-purchase-orders.routes"));

router.use("/pharmacy-expiry", require("../modules/pharmacy-expiry/pharmacy-expiry.routes"));

router.use("/pharmacy-stock-alerts", require("../modules/pharmacy-stock-alerts/pharmacy-stock-alerts.routes"));
router.use("/pharmacy-prescriptions", require("../modules/pharmacy-prescriptions/pharmacy-prescriptions.routes"));
router.use("/pharmacy-reports", require("../modules/pharmacy-reports/pharmacy-reports.routes"));
router.use("/pharmacy-activity", require("../modules/pharmacy-activity/pharmacy-activity.routes"));

router.use("/superadmin/appointments", require("../modules/superadmin-appointments/superadmin-appointments.routes"));
router.use("/admin/appointments", require("../modules/admin-appointments/admin-appointments.routes"));
router.use("/superadmin/search", searchRouter); // one search over users, patients, doctors, pharmacists, appointments

// Patient's own appointments and documents
router.use("/patient-appointments", require("../modules/patient-appointments/patient-appointments.routes"));
router.use("/doctor-appointments", require("../modules/doctor-appointments/doctor-appointments.routes"));
router.use("/patient-documents", require("../modules/patient-documents/patient-documents.routes"));
const prescriptions = require("../modules/prescriptions/prescriptions.routes");
router.use("/doctor-prescriptions", prescriptions.doctorRouter);
router.use("/patient-prescriptions", prescriptions.patientRouter);

router.get("/health", (req, res) => res.json({ success: true, message: "CareSphere API is healthy." }));

module.exports = router;
