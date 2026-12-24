// Runs the whole lead engine end to end:
// collect -> probe (httpx) -> check (emails, address, tools) -> verify (email domains) -> score (tracker) -> drafts
// Usage: node run.js            (all steps)
//        node run.js --skip-collect   (reuse the existing leads.json)
const { spawnSync } = require("child_process");
const path = require("path");
const steps = ["collect.js", "geocode.js", "probe.js", "check.js", "verify.js", "score.js", "drafts.js"].filter((s) => !(s === "collect.js" && process.argv.includes("--skip-collect")));
for (const s of steps) {
  console.log(`\n=== ${s} ===`);
  const r = spawnSync(process.execPath, [path.join(__dirname, s)], { stdio: "inherit", env: { NODE_USE_ENV_PROXY: process.env.HTTPS_PROXY ? "1" : "", ...process.env } });
  if (r.status !== 0) { console.error(`Stopped: ${s} failed.`); process.exit(r.status || 1); }
}
console.log("\nDone. Open tracker.csv (all leads, scored) and outreach.csv (draft emails).");
