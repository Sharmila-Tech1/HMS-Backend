const Joi = require("joi");

// Shared field rules. Lengths stay with each form; these only say what a valid value looks like.
const personName = (max) => Joi.string().trim().max(max)
  .pattern(/^\p{L}[\p{L}\p{M} .'’-]*$/u).messages({ "string.pattern.base": "{#label} can contain only letters, spaces and . ' -" });

// 7-15 digits, optional leading +, spaces or hyphens between digits: 9876543210, +91 98765 43210
const phone = Joi.string().trim().max(20)
  .pattern(/^\+?\d[\d\s-]{5,17}\d$/).messages({ "string.pattern.base": "{#label} must be a valid phone number (digits only, optional +)." });

// Names that must not be taken as a username (they look like roles or system accounts).
const RESERVED_USERNAMES = ["admin", "administrator", "superadmin", "root", "system", "support", "doctor", "pharmacist", "patient", "null", "undefined"];
// 3-50 characters: letters, numbers and . _ - ; starts with a letter, ends with a letter or number, no two special characters in a row.
const username = Joi.string().trim().min(3).max(50).custom((v, h) => {
  if (!/^[A-Za-z0-9._-]+$/.test(v)) return h.message("{{#label}} can contain only letters, numbers and . _ -");
  if (!/^[A-Za-z]/.test(v)) return h.message("{{#label}} must start with a letter.");
  if (!/[A-Za-z0-9]$/.test(v)) return h.message("{{#label}} must end with a letter or number.");
  if (/[._-]{2}/.test(v)) return h.message("{{#label}} can't have two special characters in a row.");
  if (RESERVED_USERNAMES.includes(v.toLowerCase())) return h.message("{{#label}} is reserved. Choose another username.");
  return v;
});

// New passwords only. Login stays lenient so existing accounts can still sign in.
const strongPassword = Joi.string().min(8).max(128)
  .pattern(/[a-z]/, "lowercase").pattern(/[A-Z]/, "uppercase").pattern(/\d/, "number")
  .messages({
    "string.pattern.name": "{#label} must have at least one uppercase letter, one lowercase letter and one number.",
  });

// Free labels such as a designation or department ("Chief Medical Officer", "Radiology & Imaging"): no angle brackets or other markup.
const label = (max) => Joi.string().trim().max(max)
  .pattern(/^[\p{L}\p{N}][\p{L}\p{N} .,&'()/-]*$/u).messages({ "string.pattern.base": "{#label} can contain only letters, numbers, spaces and . , & ' ( ) / -" });

// YYYY-MM-DD that is a real calendar date (the shape alone would let 2026-13-45 through).
const realDate = (v, h) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return v; // wrong shape: the pattern error already says so
  const [y, m, d] = v.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? v : h.message("{{#label}} must be a real date.");
};
const isoDate = Joi.string().trim().pattern(/^\d{4}-\d{2}-\d{2}$/).custom(realDate)
  .messages({ "string.pattern.base": "{{#label}} must be a date in YYYY-MM-DD format" });
// Today's date in hospital time (IST, the same +05:30 the procedures use).
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const notPast = (v, h) => (v && v < today() ? h.message("{{#label}} can't be in the past.") : v);

// Free text (names, notes, reasons, addresses): no markup.
const plain = (max) => Joi.string().trim().max(max).pattern(/^[^<>]*$/).messages({ "string.pattern.base": "{{#label}} can't contain < or >." });

// Counts the digits in a value that may also hold + - ( ) and spaces.
const digitCount = (min, max) => (v, h) => {
  const n = (v.match(/\d/g) || []).length;
  return n >= min && n <= max ? v : h.message(`{{#label}} must have ${min} to ${max} digits.`);
};

module.exports = { personName, phone, username, strongPassword, label, isoDate, notPast, plain, digitCount };
