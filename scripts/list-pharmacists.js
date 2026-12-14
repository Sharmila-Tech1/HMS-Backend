// Read-only: lists the Pharmacist accounts in the database from .env (who can log in to the pharmacist portal).
// Run: node scripts/list-pharmacists.js
const { QueryTypes } = require("sequelize");
const { sequelize } = require("../src/config/database");

sequelize.query(
  `SELECT u.id, u.username, u.email, u.is_active, u.is_locked, r.role_name, ur.is_active AS role_active
   FROM dbo.users u
   JOIN dbo.user_roles ur ON ur.user_id = u.id
   JOIN dbo.roles r ON r.id = ur.role_id
   WHERE r.role_name = 'Pharmacist'
   ORDER BY u.id`,
  { type: QueryTypes.SELECT }
)
  .then((rows) => { console.table(rows); if (!rows.length) console.log("No Pharmacist accounts in this database."); })
  .catch((err) => console.error(err.original?.message || err.message))
  .finally(() => sequelize.close());
