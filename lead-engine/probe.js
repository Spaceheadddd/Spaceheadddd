// Lead engine, step 2: live check + technology detection with httpx (ProjectDiscovery, MIT).
// httpx's -td flag uses wappalyzergo fingerprints to name the site's tech (Wix, WordPress, Shopify, chat widgets...).
// Usage: node probe.js   (reads leads.json, writes leads.json back with site_* fields)
// Needs the httpx binary: https://github.com/projectdiscovery/httpx  (go install github.com/projectdiscovery/httpx/cmd/httpx@latest)

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const FILE = path.join(__dirname, "leads.json");
const leads = JSON.parse(fs.readFileSync(FILE, "utf8"));

const norm = (u) => { if (!u) return ""; if (!/^https?:\/\//i.test(u)) u = "https://" + u.trim(); try { const x = new URL(u); return `${x.protocol}//${x.host}`; } catch { return ""; } };
const targets = [...new Set(leads.map((l) => norm(l.website)).filter(Boolean))];
console.log(`Probing ${targets.length} websites with httpx...`);

const args = ["-silent", "-json", "-sc", "-title", "-td", "-fr", "-rt", "-ip", "-cdn", "-timeout", "12", "-retries", "1", "-threads", "25", "-rl", "50", "-no-color"];
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
if (proxy) args.push("-http-proxy", proxy);
const run = spawnSync(process.env.HTTPX_BIN || "httpx", args, { input: targets.join("\n"), encoding: "utf8", maxBuffer: 1 << 28 });
if (run.error) { console.error("Could not run httpx:", run.error.message, "\nInstall it: https://github.com/projectdiscovery/httpx"); process.exit(1); }

const results = new Map();
for (const line of run.stdout.split("\n").filter(Boolean)) {
  try { const j = JSON.parse(line); results.set(norm(j.input), j); } catch {}
}

const isParked = (t = "") => /for sale|parked|domain.*(available|expired)|coming soon|under construction|account suspended|default web site page|welcome to nginx/i.test(t);

for (const l of leads) {
  const key = norm(l.website);
  if (!key) { Object.assign(l, { site_status: "no website" }); continue; }
  const j = results.get(key);
  if (!j || j.failed) { Object.assign(l, { site_status: "unreachable", http_status: "" }); continue; }
  const code = j.status_code || 0;
  let status = code >= 200 && code < 400 ? "live" : [401, 403, 429].includes(code) ? "live (blocks automated checks)" : `down (${code})`;
  if (status === "live" && isParked(j.title)) status = "parked / placeholder";
  Object.assign(l, {
    site_status: status,
    http_status: code,
    final_url: j.final_url || j.url,
    https: (j.final_url || j.url || "").startsWith("https") ? "yes" : "no",
    page_title: j.title || "",
    response_time: j.time || "",
    tech: (j.tech || []).join("; "),
    cdn: j.cdn_name || "",
  });
}

fs.writeFileSync(FILE, JSON.stringify(leads, null, 2));
const c = (s) => leads.filter((l) => (l.site_status || "").startsWith(s)).length;
console.log(`live: ${c("live")}, parked/placeholder: ${c("parked")}, down: ${c("down")}, unreachable: ${c("unreachable")}, no website: ${c("no website")}`);
