// Runs the whole lead engine end to end:
// collect -> probe (httpx) -> check (emails, address, tools) -> verify (email domains) -> score (tracker) -> drafts
// Usage: node run.js            (all steps)
//        node run.js --skip-collect   (reuse the existing leads.json)
const { spawnSync } = require("child_process");
const path = require("path");
const steps = ["collect.js", "collect_overture.py", "geocode.js", "probe.js", "check.js", "verify.js", "score.js", "drafts.js"].filter((s) => !(/^collect/.test(s) && process.argv.includes("--skip-collect")));
for (const s of steps) {
  console.log(`\n=== ${s} ===`);
  const cmd = s.endsWith(".py") ? "python3" : process.execPath;
  const r = spawnSync(cmd, [path.join(__dirname, s)], { stdio: "inherit", env: { NODE_USE_ENV_PROXY: process.env.HTTPS_PROXY ? "1" : "", ...process.env } });
  if (r.status !== 0) { console.error(`Stopped: ${s} failed.`); process.exit(r.status || 1); }
}
spawnSync("python3", [path.join(__dirname, "sheet.py")], { stdio: "inherit" });
console.log("\nDone. Open leads.xlsx (one sheet: every lead, scored, with draft emails).");
