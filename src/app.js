const path = require("path");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const config = require("./config/env");
const logger = require("./config/logger");
const routes = require("./routes/index");
const { notFoundHandler, errorHandler } = require("./middleware/error.middleware");

const app = express();

app.use(helmet());
app.use(
  cors({
    origin: config.corsOrigin,
    credentials: true,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Tunnel-Skip-Anti-Phishing-Page", "Ngrok-Skip-Browser-Warning"],
    optionsSuccessStatus: 204,
  })
);
app.use((req, res, next) => {
  if (req.method === "GET" || req.method === "HEAD") return next();
  return express.json({ limit: "2mb" })(req, res, next);
});
app.use(express.urlencoded({ extended: true }));
app.use(morgan(config.env === "production" ? "combined" : "dev", { stream: { write: (msg) => logger.info(msg.trim()) } }));

// Doctor profile pictures are public (the landing page shows them): read-only, and allowed to load on other origins.
// Only this folder is served; patient documents under uploads/ stay private behind their own download API.
app.use("/uploads/doctors", (req, res, next) => {
  res.set("Cross-Origin-Resource-Policy", "cross-origin");
  next();
}, express.static(path.resolve(__dirname, "../uploads/doctors"), { fallthrough: false, index: false, dotfiles: "deny" }));

app.use("/api/v1", routes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
