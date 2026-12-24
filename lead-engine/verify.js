// Lead engine, step 4: check each email can receive mail (the domain has MX records),
// and flag role vs personal and free-mail addresses. Sends nothing.
// Uses normal DNS, falling back to DNS-over-HTTPS (Google Public DNS) where DNS is blocked.
// Usage: node verify.js  (reads and writes leads.json)

const fs = require("fs");
const path = require("path");
const dns = require("dns").promises;

const FILE = path.join(__dirname, "leads.json");
const leads = JSON.parse(fs.readFileSync(FILE, "utf8"));
const cache = new Map();

const FREE = /@(gmail|outlook|hotmail|live|yahoo|bigpond|icloud|me|optusnet|tpg|iinet)\./i;
const ROLE = /^(info|hello|contact|reception|bookings?|admin|enquiries|enquiry|office|team|sales|appointments|frontdesk|accounts)@/i;
const SYNTAX = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;

async function hasMx(domain) {
  if (cache.has(domain)) return cache.get(domain);
  let ok = false;
  try { ok = (await dns.resolveMx(domain)).length > 0; }
  catch (e) {
    if (e.code === "ENOTFOUND" || e.code === "ECONNREFUSED" || e.code === "ETIMEOUT" || e.code === "ESERVFAIL") {
      try {
        const r = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=MX`, { signal: AbortSignal.timeout(10000) });
        const j = await r.json();
        ok = (j.Answer || []).some((a) => a.type === 15);
      } catch { ok = null; } // unknown
    }
  }
  cache.set(domain, ok);
  return ok;
}

(async () => {
  let checked = 0;
  for (const l of leads) {
    const e = (l.email_best || l.email || "").toLowerCase();
    if (!e) { l.email_check = ""; continue; }
    if (!SYNTAX.test(e)) { l.email_check = "invalid format"; continue; }
    const mx = await hasMx(e.split("@")[1]);
    l.email_check = mx === true ? "can receive mail" : mx === false ? "no mail server" : "unknown";
    l.email_type = ROLE.test(e) ? "role" : "personal";
    l.email_free = FREE.test(e) ? "yes" : "no";
    checked++;
  }
  fs.writeFileSync(FILE, JSON.stringify(leads, null, 2));
  const n = (s) => leads.filter((l) => l.email_check === s).length;
  console.log(`Emails checked: ${checked}. Can receive mail: ${n("can receive mail")}, no mail server: ${n("no mail server")}, invalid: ${n("invalid format")}, unknown: ${n("unknown")}`);
})();
