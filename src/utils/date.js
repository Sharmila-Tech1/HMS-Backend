const Joi = require("joi");

// Dates come as DD/MM/YYYY (what the UI shows, e.g. 12/11/2026) or YYYY-MM-DD; both reach the procedures as YYYY-MM-DD.
const toIso = (value, helpers) => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  const iso = m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : value;
  const d = new Date(`${iso}T00:00:00Z`);
  const real = /^\d{4}-\d{2}-\d{2}$/.test(iso) && d.toISOString().slice(0, 10) === iso; // rejects 31/02/2026
  return real ? iso : helpers.error("any.invalid");
};
const dateParam = Joi.string().trim().custom(toIso).messages({ "any.invalid": "Use a real date as DD/MM/YYYY or YYYY-MM-DD." });

module.exports = { dateParam };
