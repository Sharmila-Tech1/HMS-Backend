// Read-only: reports the real signature and output columns of the pharmacy prescription
// procedures, so the API can be written against what they actually return.
// Run: node scripts/inspect-prescription-sps.js        (uses .env; writes nothing)
//
// Only the read procedures are executed. sp_SetPrescriptionStatus and sp_SetPrescriptionPriority
// change data, so this script prints their parameters and never calls them.
const { QueryTypes } = require("sequelize");
const { sequelize } = require("../src/config/database");

const READ = [
  "sp_Pharmacy_GetPrescriptions",
  "sp_GetPrescriptionFilters",
  "sp_GetPrescriptionSummary",
  "sp_GetPrescriptionById",
  "sp_GetPatientPrescriptionHistory",
  "sp_GetPatientReports",
];
const WRITE = ["sp_SetPrescriptionStatus", "sp_SetPrescriptionPriority"];

const q = (sql, replacements) => sequelize.query(sql, { replacements, type: QueryTypes.SELECT });

// Each procedure's parameters, with type and whether it has a default (optional).
async function signatures(names) {
  const rows = await q(
    `SELECT p.name AS sp, pr.name AS param, t.name AS type, pr.max_length, pr.has_default_value, pr.parameter_id
       FROM sys.procedures p
       JOIN sys.parameters pr ON pr.object_id = p.object_id
       JOIN sys.types t ON t.user_type_id = pr.user_type_id
      WHERE p.name IN (:names)
      ORDER BY p.name, pr.parameter_id`,
    { names }
  );
  const byName = new Map();
  for (const r of rows) byName.set(r.sp, [...(byName.get(r.sp) || []), r]);
  return byName;
}

// The driver merges every result set into one flat array, so group consecutive rows
// that share the same column names: that shows where one result set ends and the next begins.
function resultSets(rows) {
  const sets = [];
  for (const row of rows) {
    const keys = Object.keys(row).join(", ");
    const last = sets[sets.length - 1];
    if (last && last.keys === keys) last.count += 1;
    else sets.push({ keys, count: 1, sample: row });
  }
  return sets;
}

const show = (name, rows) => {
  const sets = resultSets(rows);
  if (!sets.length) return console.log("   (no rows)");
  sets.forEach((s, i) => {
    console.log(`   result set ${i + 1} — ${s.count} row(s)`);
    console.log(`     columns: ${s.keys}`);
    console.log(`     first row: ${JSON.stringify(s.sample)}`);
  });
};

(async () => {
  // A real pharmacist account, since every procedure checks the caller's role.
  const [pharmacist] = await q(
    `SELECT TOP 1 u.id FROM users u
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN roles r ON r.id = ur.role_id
      WHERE r.role_name = 'Pharmacist' AND u.is_active = 1
      ORDER BY u.id`
  );
  if (!pharmacist) throw new Error("No active Pharmacist account found — create one before running this.");
  const userId = pharmacist.id;
  console.log(`Calling as pharmacist user id ${userId}\n`);

  const sigs = await signatures([...READ, ...WRITE]);

  for (const sp of [...READ, ...WRITE]) {
    const params = sigs.get(sp);
    console.log(`=== ${sp}`);
    if (!params) { console.log("   NOT IN DATABASE\n"); continue; }
    params.forEach((p) => console.log(`   ${p.param} ${p.type}${p.max_length > 0 && /char/.test(p.type) ? `(${p.max_length})` : ""}${p.has_default_value ? " = optional" : ""}`));
    console.log("");
  }

  // 1. The queue, which also gives us ids for the by-id procedures.
  console.log("=== sp_Pharmacy_GetPrescriptions (no filters)");
  const queue = await q("EXEC dbo.sp_Pharmacy_GetPrescriptions @LoggedInUserId = :userId, @Search = NULL, @Priority = NULL", { userId });
  show("queue", queue);

  for (const sp of ["sp_GetPrescriptionFilters", "sp_GetPrescriptionSummary"]) {
    console.log(`\n=== ${sp}`);
    show(sp, await q(`EXEC dbo.${sp} @LoggedInUserId = :userId`, { userId }));
  }

  const pick = (...keys) => {
    for (const row of queue) for (const k of keys) if (row[k] != null) return row[k];
    return null;
  };
  const prescriptionId = pick("PrescriptionId", "prescription_id", "Id");
  const patientId = pick("PatientId", "patient_id");

  if (prescriptionId) {
    console.log(`\n=== sp_GetPrescriptionById (PrescriptionId = ${prescriptionId})`);
    show("byId", await q("EXEC dbo.sp_GetPrescriptionById @LoggedInUserId = :userId, @PrescriptionId = :prescriptionId", { userId, prescriptionId }));
  } else console.log("\nNo prescriptions in the queue, so sp_GetPrescriptionById was not called.");

  if (patientId) {
    console.log(`\n=== sp_GetPatientPrescriptionHistory (PatientId = ${patientId})`);
    show("history", await q("EXEC dbo.sp_GetPatientPrescriptionHistory @LoggedInUserId = :userId, @PatientId = :patientId", { userId, patientId }));
    console.log(`\n=== sp_GetPatientReports (PatientId = ${patientId})`);
    show("reports", await q("EXEC dbo.sp_GetPatientReports @PatientId = :patientId", { patientId }));
  } else console.log("\nNo patient id in the queue rows, so the patient procedures were not called.");

  await sequelize.close();
})().catch(async (err) => {
  console.error(err.original?.message || err.message);
  await sequelize.close().catch(() => {});
  process.exit(1);
});
