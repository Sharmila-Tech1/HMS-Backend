// Read-only check: why does a doctor's ProfileImageUrl come back null after an upload?
// Run: node scripts/check-doctor-photo.js 53     (uses .env; changes nothing in the database)
const { QueryTypes } = require("sequelize");
const { sequelize } = require("../src/config/database");

const doctorId = Number(process.argv[2] || 53);
const q = (sql, replacements = {}) => sequelize.query(sql, { replacements, type: QueryTypes.SELECT });
const imageLike = (name) => /image|photo|picture/i.test(name);
const line = (t) => console.log(`\n=== ${t}`);

(async () => {
  // 1. Which columns can hold a picture, and in which tables?
  line("Columns named like image / photo / picture");
  const cols = await q(`SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE, CHARACTER_MAXIMUM_LENGTH
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE COLUMN_NAME LIKE '%image%' OR COLUMN_NAME LIKE '%photo%' OR COLUMN_NAME LIKE '%picture%'`);
  console.table(cols);

  // 2. What is stored for this doctor in those tables right now?
  for (const { TABLE_NAME, COLUMN_NAME } of cols.filter((c) => /doctor/i.test(c.TABLE_NAME))) {
    const keys = (await q(`SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = :t`, { t: TABLE_NAME }))
      .map((c) => c.COLUMN_NAME);
    const idCol = ["DoctorId", "doctor_id", "Id", "id"].find((k) => keys.includes(k));
    if (!idCol) continue;
    line(`Stored value: ${TABLE_NAME}.${COLUMN_NAME} for ${idCol} = ${doctorId}`);
    console.table(await q(`SELECT [${idCol}] AS DoctorKey, [${COLUMN_NAME}] AS StoredValue FROM dbo.[${TABLE_NAME}] WHERE [${idCol}] = :id`, { id: doctorId }));
  }

  // 3. What do the procedures do with the picture?
  for (const sp of ["usp_Doctor_SetProfileImage", "usp_Doctor_GetAllDoctors", "usp_Doctor_GetProfile", "usp_Doctor_GetProfileByUserId"]) {
    const [{ def } = {}] = await q("SELECT OBJECT_DEFINITION(OBJECT_ID(:name)) AS def", { name: `dbo.${sp}` });
    line(`${sp}${def ? "" : "  -> NOT IN DATABASE"}`);
    if (!def) continue;
    const lines = def.split(/\r?\n/);
    const shown = sp === "usp_Doctor_SetProfileImage" ? lines : lines.filter(imageLike);
    console.log(shown.length ? shown.join("\n") : "(no line mentions image / photo / picture)");
  }

  // 4. What do the "get" procedures actually return for this doctor?
  const [admin] = await q(`SELECT TOP 1 u.id AS UserId FROM dbo.users u
    JOIN dbo.user_roles ur ON ur.user_id = u.id JOIN dbo.roles r ON r.id = ur.role_id
    WHERE r.role_name = 'SuperAdmin' AND u.is_active = 1 AND ur.is_active = 1`);
  if (!admin) return console.log("\nNo active SuperAdmin user found: skipped the procedure calls.");

  line(`usp_Doctor_GetProfile (as SuperAdmin user ${admin.UserId}) for doctor ${doctorId}`);
  const [profile] = await q("EXEC dbo.usp_Doctor_GetProfile @LoggedInUserId = :u, @DoctorId = :d", { u: admin.UserId, d: doctorId });
  console.log("columns:", profile ? Object.keys(profile).join(", ") : "(no row)");
  console.log("image columns:", profile ? Object.fromEntries(Object.entries(profile).filter(([k]) => imageLike(k))) : "-");

  line("usp_Doctor_GetAllDoctors: this doctor's row");
  const all = await q("EXEC dbo.usp_Doctor_GetAllDoctors @LoggedInUserId = :u", { u: admin.UserId });
  const row = all.find((r) => Number(r.DoctorId ?? r.doctor_id ?? r.Id) === doctorId);
  console.log("columns:", all[0] ? Object.keys(all[0]).join(", ") : "(no rows)");
  console.log("image columns:", row ? Object.fromEntries(Object.entries(row).filter(([k]) => imageLike(k))) : "(doctor not in list)");
})()
  .catch((err) => console.error("\nCheck failed:", err.original?.message || err.message))
  .finally(() => sequelize.close());
