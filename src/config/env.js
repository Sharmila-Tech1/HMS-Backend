require("dotenv").config();

function required(name, fallback) {
  const value = process.env[name] ?? fallback;
  if (value === undefined) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

module.exports = {
  env: process.env.NODE_ENV || "development",
  port: Number(process.env.PORT) || 5000,

  db: {
    host: process.env.DB_HOST || "127.0.0.1",
    port: Number(process.env.DB_PORT) || 1433,
    instance: process.env.DB_INSTANCE || "", // e.g. SQLEXPRESS01 for DESKTOP-XXXX\SQLEXPRESS01
    name: required("DB_NAME", "HIMS"),
    user: required("DB_USER", "sa"),
    password: process.env.DB_PASSWORD || "",
    encrypt: process.env.DB_ENCRYPT === "true",
    logging: process.env.DB_LOGGING === "true",
  },

  jwt: {
    secret: required("JWT_SECRET", "dev-only-secret-change-me"),
    expiresIn: process.env.JWT_EXPIRES_IN || "8h",
  },

  // sp_RescheduleAppointment only accepts an Admin / SuperAdmin @LoggedInUserId. The patient reschedule API checks the appointment
  // is the patient's own, then runs the procedure as this staff user. Empty = run it as the patient (works once the DB team lets patients through).
  rescheduleServiceUserId: process.env.RESCHEDULE_SERVICE_USER_ID ? Number(process.env.RESCHEDULE_SERVICE_USER_ID) : null,

  // usp_Doctor_GetAllDoctors only answers SuperAdmin / Admin users. Patient and landing-page doctor lists run it as this staff user
  // (read-only, and only id/name/speciality/fee style fields are ever returned to the caller). Falls back to RESCHEDULE_SERVICE_USER_ID.
  serviceUserId: Number(process.env.SERVICE_USER_ID || process.env.RESCHEDULE_SERVICE_USER_ID) || null,

  bcryptSaltRounds: Number(process.env.BCRYPT_SALT_ROUNDS) || 10,

  // comma-separated list, e.g. CORS_ORIGIN=http://localhost:5173,http://192.168.0.41:5173
  corsOrigin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(",").map((o) => o.trim()) : "*",
};
