// Read-only smoke test: signs in as each role and calls every GET route that needs no :id, in-process (no server needed).
// Run: npm run smoke        (list only, no database: npm run smoke -- --list)
// Credentials (any you leave out are skipped), PowerShell example:  $env:SMOKE_DOCTOR="drjohn:Doctor@123"
//   SMOKE_SUPERADMIN, SMOKE_ADMIN, SMOKE_DOCTOR, SMOKE_PATIENT, SMOKE_PHARMACIST   each "username:password"
// Only GET calls are made, so nothing in the database changes. POST/PUT/PATCH/DELETE routes are listed, not run.
const http = require("http");
const app = require("../src/app");

const ROLES = [
  ["SuperAdmin", "SMOKE_SUPERADMIN", "/auth/login"],
  ["Admin", "SMOKE_ADMIN", "/auth/login"],
  ["Doctor", "SMOKE_DOCTOR", "/doctor-auth/login"],
  ["Patient", "SMOKE_PATIENT", "/patient-auth/login"],
  ["Pharmacist", "SMOKE_PHARMACIST", "/pharmacist-auth/login"],
];

// Express 4: walk the router stack and rebuild each full path.
const mountOf = (layer) => layer.regexp.fast_slash ? "" : layer.regexp.source
  .replace("\\/?(?=\\/|$)", "").replace(/^\^/, "").replace(/\\\//g, "/").replace(/\(\?:\(\[\^\/\]\+\?\)\)/g, ":param");
function routesOf(stack, prefix = "", out = []) {
  for (const l of stack) {
    if (l.route) Object.keys(l.route.methods).forEach((m) => out.push({ method: m.toUpperCase(), path: prefix + l.route.path }));
    else if (l.name === "router" && l.handle.stack) routesOf(l.handle.stack, prefix + mountOf(l), out);
  }
  return out;
}
const all = routesOf(app._router.stack).map((r) => ({ ...r, path: r.path.replace(/^\/api\/v1/, "") })); // paths are called under the /api/v1 base below
const gets = all.filter((r) => r.method === "GET" && !r.path.includes(":"));
const withParams = all.filter((r) => r.method === "GET" && r.path.includes(":"));
const writes = all.filter((r) => r.method !== "GET");

const findToken = (o) => !o || typeof o !== "object" ? null : (typeof o.token === "string" ? o.token : Object.values(o).map(findToken).find(Boolean) || null);

(async () => {
  console.log(`${all.length} routes: ${gets.length} GET to test, ${withParams.length} GET with :id (skipped), ${writes.length} write routes (skipped).`);
  if (process.argv.includes("--list")) { all.forEach((r) => console.log(r.method.padEnd(7), r.path)); return process.exit(0); }

  const server = http.createServer(app).listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const call = async (path, token, init = {}) => {
    try {
      const res = await fetch(base + path, { ...init, headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) }, signal: AbortSignal.timeout(60000) });
      return { status: res.status, body: await res.json().catch(() => null) };
    } catch (e) { return { status: "ERR", body: { message: e.message } }; }
  };

  const tokens = {};
  for (const [role, envName, path] of ROLES) {
    const cred = process.env[envName];
    if (!cred) { console.log(`${role.padEnd(11)} skipped (no ${envName})`); continue; }
    const i = cred.indexOf(":");
    const r = await call(path, null, { method: "POST", body: JSON.stringify({ usernameOrEmail: cred.slice(0, i), password: cred.slice(i + 1) }) });
    tokens[role] = r.status === 200 ? findToken(r.body) : null;
    console.log(`${role.padEnd(11)} login ${tokens[role] ? "OK" : `FAILED (${r.status}: ${r.body?.message || "no message"})`}`);
  }
  const roles = Object.keys(tokens).filter((r) => tokens[r]);
  if (!roles.length) { console.log("\nNo role could sign in; set the SMOKE_* variables and run again."); return process.exit(1); }

  const problems = [];
  console.log(`\n${"GET route".padEnd(52)} ${roles.map((r) => r.slice(0, 6).padEnd(7)).join("")}`);
  for (const r of gets) {
    const cells = [];
    for (const role of roles) {
      const res = await call(r.path, tokens[role]);
      cells.push(String(res.status).padEnd(7));
      if (res.status === 500 || res.status === "ERR") problems.push(`${r.path} as ${role}: ${res.status} ${res.body?.message || ""}`);
    }
    if (cells.every((c) => c.trim() === "404")) problems.push(`${r.path}: 404 for every role (route missing or data not found)`);
    console.log(`${r.path.padEnd(52)} ${cells.join("")}`);
  }
  console.log(`\n${problems.length ? `${problems.length} thing(s) to look at:\n- ${problems.join("\n- ")}` : "No server errors. Every route either worked or refused the role (401/403) as expected."}`);
  console.log("\nSkipped GET routes with :id (test these by hand or in Postman):\n" + withParams.map((r) => "  " + r.path).join("\n"));
  process.exit(problems.length ? 1 : 0);
})();
