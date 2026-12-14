const { rateLimit } = require("express-rate-limit");
const { failure } = require("../utils/response");
const { rateLimits } = require("../config/env");

function bySource(limit) {
  return rateLimit({
    windowMs: rateLimits.windowMs,
    limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (_req, res) => failure(res, {
      status: 429,
      message: "Too many requests. Please try again later.",
    }),
  });
}

const staffRegistrationLimiter = rateLimit({
  windowMs: rateLimits.windowMs,
  limit: 50,
  keyGenerator: (req) => `staff:${req.user.id}`,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler: (_req, res) => failure(res, {
    status: 429,
    message: "Too many registration requests. Please try again later.",
  }),
});

module.exports = {
  loginSourceLimiter: bySource(rateLimits.loginSource),
  registrationSourceLimiter: bySource(rateLimits.registrationSource),
  bookingSourceLimiter: bySource(rateLimits.bookingSource),
  staffRegistrationLimiter,
};