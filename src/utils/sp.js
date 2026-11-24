const { QueryTypes } = require("sequelize");
const { sequelize } = require("../config/database");
const { ApiError } = require("../middleware/error.middleware");

/**
 * Runs a stored procedure and returns its rows.
 *
 * Handles:
 * 1. StatusCode >= 400 returned by stored procedures.
 * 2. RAISERROR / THROW with SQL error numbers >= 50000.
 * 3. Inventory-specific SQL THROW error codes.
 * 4. SQL TIME values returned as JavaScript Date objects.
 * 5. Doctor SP responses using lowercase statusCode/message.
 */

// Map SQL error messages to HTTP status codes.
const raiserrorStatus = (message = "") =>
  /^(only |access denied)/i.test(message)
    ? 403
    : /not found/i.test(message)
    ? 404
    : /already|overlap/i.test(message)
    ? 409
    : 400;

// Inventory and pharmacy-specific SQL THROW error mappings.
const THROW_STATUS = {
  56010: 403,
  51010: 404,
  56020: 400,
  56011: 400,
  56030: 409,
  56102: 400,
  56103: 400,
  56104: 400,
  // Prescription procedures (confirmed by the DB team): invalid priority / JSON / empty order / appointment / medicine, amend after dispensing, cross-doctor.
  51003: 400,
  51004: 400,
  51005: 400,
  51006: 400,
  51007: 400,
  51103: 409,
  51202: 403,
};

// SQL TIME columns arrive as Date objects on 1970-01-01.
// Convert them into HH:mm format.
//
// Example:
// 1970-01-01T10:00:00.000Z -> "10:00"
const timeOnly = (v) => {
  const iso =
    v instanceof Date && !Number.isNaN(v.getTime())
      ? v.toISOString()
      : v;

  return typeof iso === "string" &&
    /^1970-01-01T\d\d:\d\d/.test(iso)
    ? iso.slice(11, 16)
    : v;
};

// Normalize SQL TIME values in each result row.
const withTimes = (row) =>
  Object.fromEntries(
    Object.entries(row).map(([k, v]) => [k, timeOnly(v)])
  );

/**
 * Execute a stored procedure.
 *
 * @param {string} sql - SQL stored procedure execution statement.
 * @param {object} replacements - Named SQL parameters.
 * @param {object} options - Additional Sequelize query options.
 * @returns {Promise<object[]>} Stored procedure result rows.
 */
async function runSp(sql, replacements = {}, options = {}) {
  let rows;

  try {
    rows = await sequelize.query(sql, {
      replacements,
      type: QueryTypes.SELECT,
      ...options,
    });
  } catch (err) {
    const { number, message } = err.original || {};

    // THROW "403: Access denied..." (the prescription procedures): the number prefix is the HTTP status.
    const coded = /^([45]\d\d):\s*([\s\S]*)$/.exec(message || "");
    if (coded) throw new ApiError(Number(coded[1]), coded[2]);

    // Re-throw non-user-defined SQL errors.
    if (!(number >= 50000)) {
      throw err;
    }

    // Convert SQL THROW / RAISERROR into API errors.
    throw new ApiError(
      THROW_STATUS[number] ?? raiserrorStatus(message || ""),
      message || "Stored procedure failed."
    );
  }

  // Read status codes from different stored procedure formats.
  const first = rows[0] || {};

  const status = Number(
    first.StatusCode ??
    first.statusCode ??
    first.status_code
  );

  // Convert SP business errors into API errors.
  if (status >= 400) {
    throw new ApiError(
      status,
      first.Message || first.message || "Request failed."
    );
  }

  // Remove status-code fields and normalize returned data.
  return rows.map(
    ({ StatusCode, status_code, statusCode, ...raw }) => {
      const row = withTimes(raw);

      // Preserve existing doctor SP response normalization.
      if (
        statusCode === undefined ||
        row.message === undefined
      ) {
        return row;
      }

      const { message, ...rest } = row;

      return {
        ...rest,
        Message: message,
      };
    }
  );
}

module.exports = { runSp };
