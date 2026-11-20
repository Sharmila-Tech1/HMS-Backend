const { QueryTypes } = require("sequelize");
const { sequelize } = require("../config/database");
const { ApiError } = require("../middleware/error.middleware");

/**
 * Runs a stored procedure and returns its rows (StatusCode column removed).
 * HIMS procedures report failures two ways; both become an ApiError:
 *  - a { StatusCode >= 400, Message } row
 *  - RAISERROR (SQL error 50000), status read from the wording:
 *    "Only ..." / "Access denied" -> 403, "... not found" -> 404, "already ..." / "overlaps" -> 409, anything else -> 400
 */
const raiserrorStatus = (message) =>
  /^(only |access denied)/i.test(message) ? 403 : /not found/i.test(message) ? 404 : /already|overlap/i.test(message) ? 409 : 400;

// SQL TIME columns (opdStartTime, StartTime, ShiftStartTime...) arrive as a Date on 1970-01-01; the API returns plain "HH:mm".
// (also handles the same value already turned into text, "1970-01-01T10:00:00.000Z")
const timeOnly = (v) => {
  const iso = v instanceof Date && !Number.isNaN(v.getTime()) ? v.toISOString() : v;
  return typeof iso === "string" && /^1970-01-01T\d\d:\d\d/.test(iso) ? iso.slice(11, 16) : v;
};
const withTimes = (row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, timeOnly(v)]));

async function runSp(sql, replacements = {}, options = {}) {
  let rows;
  try {
    rows = await sequelize.query(sql, { replacements, type: QueryTypes.SELECT, ...options });
  } catch (err) {
    // THROW "403: Access denied..." (the prescription procedures): the number prefix is the HTTP status.
    const coded = /^([45]\d\d):\s*([\s\S]*)$/.exec(err.original?.message || "");
    if (coded) throw new ApiError(Number(coded[1]), coded[2]);
    if (err.original?.number !== 50000) throw err;
    const { message } = err.original;
    throw new ApiError(raiserrorStatus(message), message);
  }

  const first = rows[0] || {};
  const status = Number(first.StatusCode ?? first.statusCode ?? first.status_code);
  if (status >= 400) throw new ApiError(status, first.Message || first.message || "Request failed.");
  // usp_Doctor_* procedures answer with lowercase "statusCode, message" columns: drop statusCode, expose message as Message.
  return rows.map(({ StatusCode, status_code, statusCode, ...raw }) => {
    const row = withTimes(raw);
    if (statusCode === undefined || row.message === undefined) return row;
    const { message, ...rest } = row;
    return { ...rest, Message: message };
  });
}

module.exports = { runSp };
