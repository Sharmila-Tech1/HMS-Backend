// Calls the running server with a token signed for a known-good pharmacist id, to separate
// "the procedures reject us" from "the login is sending the wrong id".
// Run the server first, then: node scripts/try-as-pharmacist.js [userId]   (default 14)
const http = require("http");
const { signToken } = require("../src/utils/jwt");
const config = require("../src/config/env");

const userId = Number(process.argv[2] || 14);
const token = signToken({ sub: userId, roleName: "Pharmacist" });
const paths = [
  "/api/v1/pharmacy-inventory/categories",
  "/api/v1/pharmacy-inventory/summary",
  "/api/v1/pharmacy-stock-alerts",
  "/api/v1/pharmacy-prescriptions",
];

const call = (path) =>
  new Promise((resolve) => {
    const req = http.request(
      { host: "127.0.0.1", port: config.port, path, headers: { Authorization: `Bearer ${token}` } },
      (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve({ path, status: res.statusCode, body }));
      }
    );
    req.on("error", (e) => resolve({ path, status: 0, body: e.message }));
    req.end();
  });

(async () => {
  console.log(`Calling as user id ${userId} on port ${config.port}\n`);
  for (const path of paths) {
    const r = await call(path);
    const short = r.body.length > 300 ? `${r.body.slice(0, 300)}...` : r.body;
    console.log(`${String(r.status).padEnd(4)} ${path}\n     ${short}\n`);
  }
  console.log("Token used (paste into Postman if you want to poke further):");
  console.log(token);
})();
