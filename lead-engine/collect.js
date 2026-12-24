// Lead engine, step 1: collect local businesses from OpenStreetMap (free).
// Usage:  node collect.js            -> writes leads.json, leads.csv, summary.txt
// No packages needed (Node 18+). Data (c) OpenStreetMap contributors, ODbL.

const fs = require("fs");
const path = require("path");

const ENDPOINT = process.env.OVERPASS_URL || "https://overpass-api.de/api/interpreter";
const OUT = __dirname;

// Areas: local government areas around Newcastle NSW.
const AREAS = ["City of Newcastle", "City of Lake Macquarie", "City of Maitland", "Port Stephens Council"];

// Niches -> OpenStreetMap tags that identify them.
const NICHES = {
  "barber-salon": [
    '["shop"="hairdresser"]',
    '["shop"="beauty"]',
    '["shop"="hairdresser_supply"]',
  ],
  "allied-health": [
    '["healthcare"="physiotherapist"]',
    '["healthcare"="podiatrist"]',
    '["healthcare"="psychotherapist"]',
    '["healthcare"="occupational_therapist"]',
    '["healthcare"="alternative"]',          // chiro, osteo, acupuncture etc.
    '["healthcare:speciality"~"chiropract|osteopath"]',
    '["shop"="massage"]',
    '["amenity"="clinic"]["healthcare:speciality"~"physio|chiro|osteo|podiat|massage"]',
  ],
};

function buildQuery() {
  const areaDefs = AREAS.map((a, i) => `area["name"="${a}"]["boundary"="administrative"]->.a${i};`).join("\n");
  const parts = [];
  for (const tags of Object.values(NICHES))
    for (const t of tags)
      AREAS.forEach((_, i) => parts.push(`nwr${t}(area.a${i});`));
  return `[out:json][timeout:120];\n${areaDefs}\n(\n${parts.join("\n")}\n);\nout center tags;`;
}

function nicheOf(tags) {
  if (tags.shop === "hairdresser" || tags.shop === "beauty" || tags.shop === "hairdresser_supply") return "barber-salon";
  return "allied-health";
}

function categoryOf(t) {
  const s = (t["healthcare:speciality"] || "").toLowerCase();
  const n = (t.name || "").toLowerCase();
  if (t.shop === "hairdresser") return /barber/.test(n) || t.hairdresser === "barber" || t.male === "yes" ? "barber" : "hair salon";
  if (t.shop === "beauty") return t.beauty ? `beauty (${t.beauty})` : "beauty";
  if (t.shop === "massage") return "massage";
  if (t.healthcare === "physiotherapist" || /physio/.test(s + n)) return "physiotherapy";
  if (/chiro/.test(s + n)) return "chiropractic";
  if (/osteo/.test(s + n)) return "osteopathy";
  if (t.healthcare === "podiatrist" || /podiat/.test(s + n)) return "podiatry";
  if (t.healthcare === "psychotherapist" || /psych/.test(s + n)) return "psychology";
  if (/massage/.test(s + n)) return "massage";
  return t.healthcare || t.amenity || "other";
}

const clean = (v) => (v || "").toString().trim();
const domainOf = (url) => { try { return new URL(/^https?:/.test(url) ? url : "https://" + url).hostname.replace(/^www\./, ""); } catch { return ""; } };

function toLead(el) {
  const t = el.tags || {};
  const website = clean(t.website || t["contact:website"] || t.url);
  return {
    id: `osm-${el.type}-${el.id}`,
    name: clean(t.name),
    niche: nicheOf(t),
    category: categoryOf(t),
    suburb: clean(t["addr:suburb"] || t["addr:city"] || t["addr:place"]),
    address: [t["addr:housenumber"], t["addr:street"]].filter(Boolean).join(" "),
    postcode: clean(t["addr:postcode"]),
    phone: clean(t.phone || t["contact:phone"]),
    website,
    domain: domainOf(website),
    email: clean(t.email || t["contact:email"]),
    facebook: clean(t["contact:facebook"] || t.facebook),
    instagram: clean(t["contact:instagram"] || t.instagram),
    hours: clean(t.opening_hours),
    lat: el.lat ?? el.center?.lat,
    lon: el.lon ?? el.center?.lon,
    source: "openstreetmap",
    status: "new",
  };
}

function dedupe(leads) {
  const seen = new Map();
  for (const l of leads) {
    if (!l.name) continue;
    const key = l.domain || l.phone.replace(/\D/g, "") || `${l.name.toLowerCase()}|${l.suburb.toLowerCase()}`;
    if (!seen.has(key)) seen.set(key, l);
  }
  return [...seen.values()];
}

function toCSV(rows) {
  const cols = Object.keys(rows[0] || { id: "" });
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  return [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
}

function summary(leads) {
  const count = (f) => leads.reduce((m, l) => ((m[f(l)] = (m[f(l)] || 0) + 1), m), {});
  const fmt = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `  ${k || "(unknown)"}: ${v}`).join("\n");
  const pct = (n) => `${n} (${Math.round((100 * n) / (leads.length || 1))}%)`;
  return [
    `Total businesses: ${leads.length}`,
    `With website: ${pct(leads.filter((l) => l.website).length)}`,
    `With phone: ${pct(leads.filter((l) => l.phone).length)}`,
    `With public email: ${pct(leads.filter((l) => l.email).length)}`,
    `\nBy niche:\n${fmt(count((l) => l.niche))}`,
    `\nBy category:\n${fmt(count((l) => l.category))}`,
    `\nBy suburb (top 25):\n${fmt(count((l) => l.suburb)).split("\n").slice(0, 25).join("\n")}`,
  ].join("\n");
}

(async () => {
  console.log("Asking OpenStreetMap for businesses...");
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "lead-engine/0.1" },
    body: "data=" + encodeURIComponent(buildQuery()),
  });
  if (!res.ok) throw new Error(`Overpass error ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  const leads = dedupe((data.elements || []).map(toLead)).sort((a, b) => a.niche.localeCompare(b.niche) || a.suburb.localeCompare(b.suburb) || a.name.localeCompare(b.name));
  fs.writeFileSync(path.join(OUT, "leads.json"), JSON.stringify(leads, null, 2));
  fs.writeFileSync(path.join(OUT, "leads.csv"), toCSV(leads));
  const s = summary(leads);
  fs.writeFileSync(path.join(OUT, "summary.txt"), s + "\n");
  console.log(s);
})().catch((e) => { console.error(e.message); process.exit(1); });
