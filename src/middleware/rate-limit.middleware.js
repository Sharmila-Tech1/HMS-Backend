// Tiny in-memory limiter for public routes (per IP). ponytail: resets on restart and is per server; use express-rate-limit/Redis if you run several instances.
const hits = new Map();
const rateLimit = (max, windowMs) => (req, res, next) => {
  if (process.env.NODE_ENV === "test") return next();
  const now = Date.now();
  const rec = hits.get(req.ip);
  if (!rec || now > rec.reset) { hits.set(req.ip, { count: 1, reset: now + windowMs }); return next(); }
  if (++rec.count > max) return res.status(429).json({ success: false, message: "Too many requests. Please try again later." });
  next();
};
module.exports = { rateLimit };
