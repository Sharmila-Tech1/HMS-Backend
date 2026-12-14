const Joi = require("joi");

// GET routes accept either an id ("8") or a username ("ravi01") in the same :key slot.
// Usernames start with a letter (see rules.username), so a value of only digits is always an id.
const keyParamSchema = Joi.object({
  key: Joi.alternatives(Joi.string().pattern(/^\d{1,15}$/), Joi.string().trim().min(3).max(50).pattern(/^[A-Za-z0-9._-]+$/).pattern(/^\d+$/, { invert: true })).required(), // an id, or a username that is not all digits
});

const byIdOrUsername = (key) => (/^\d+$/.test(key) ? { id: Number(key), username: null } : { id: null, username: key });

module.exports = { keyParamSchema, byIdOrUsername };
