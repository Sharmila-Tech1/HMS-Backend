const { rateLimits } = require("../../config/env");
const { ApiError } = require("../../middleware/error.middleware");

const attempts = new Map();

setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of attempts) {
    if (bucket.expiresAt <= now) attempts.delete(key);
  }
}, rateLimits.windowMs).unref();

async function checkLoginAttempt(userId, identifier, checkCredentials) {
  const key = userId == null
    ? `identifier:${identifier.trim().toLowerCase()}`
    : `user:${userId}`;
  const now = Date.now();
  let bucket = attempts.get(key);
  if (!bucket || bucket.expiresAt <= now) {
    bucket = { count: 0, expiresAt: now + rateLimits.windowMs };
    attempts.set(key, bucket);
  }

  if (bucket.count >= rateLimits.loginAccount) {
    const error = new ApiError(429, "Too many login attempts. Please try again later.");
    error.retryAfter = Math.ceil((bucket.expiresAt - now) / 1000);
    throw error;
  }

  // Reserve before the asynchronous password check so concurrent requests share the limit.
  bucket.count += 1;
  let valid = false;
  try {
    valid = await checkCredentials();
    return valid;
  } catch (error) {
    bucket.count -= 1;
    throw error;
  } finally {
    if (valid) bucket.count -= 1;
    if (bucket.count === 0 && attempts.get(key) === bucket) attempts.delete(key);
  }
}

module.exports = { checkLoginAttempt };