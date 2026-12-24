// Lead engine, step 5: score every lead 0-100, give it a priority band, a pitch angle,
// and export the tracker (tracker.csv opens in Google Sheets / Excel).
// Usage: node score.js  (reads and writes leads.json, writes tracker.csv + report.txt)

const fs = require("fs");
const realTool = (s) => (s || "").split("; ").find((x) => x && !/mentioned/.test(x)) || "";
const path = require("path");
const DIR = __dirname;
const leads = JSON.parse(fs.readFileSync(path.join(DIR, "leads.json"), "utf8"));

const CHAINS = /\b(just cuts|price attack|hairhouse|rodney wayne|toni ?& ?guy|kmart|priceline|specsavers|opsm|bupa|national dental care|pacific smiles|maven dental|mcdonald|kfc|domino|hungry jack|subway|nando|guzman|grill'?d|zambrero|sushi train|vet hq|greencross|petbarn|lone star|outback|hog'?s breath|sizzler|rashays)\b/i;
const BOOKING_NICHES = new Set(["barber-salon", "allied-health", "other-appointments"]);

function score(l) {
  let s = 0; const why = [];
  const live = (l.site_status || "").startsWith("live");
  const tools = [l.chat_tool, l.ai_tool].filter(Boolean).join("; ");
  const tech = (l.tech || "").toLowerCase();
  if (BOOKING_NICHES.has(l.niche)) { s += 25; why.push("booking niche"); }
  else if (l.niche === "restaurant") {
    if (/yes|required|recommended/.test(l.takes_reservations || "") || /opentable|nowbookit|sevenrooms|quandoo|resdiary|bookings \(mentioned\)/i.test(l.booking_tool || "")) { s += 25; why.push("takes reservations"); }
    else { s += 10; why.push("restaurant"); }
  }
  if (live && !tools && !/intercom|tawk|tidio|crisp|livechat|drift|zendesk|hubspot|freshchat/.test(tech)) { s += 20; why.push("no chat on site"); }
  else if (/tawk|tidio|facebook chat|crisp/i.test(tools + tech) && !l.ai_tool) { s += 10; why.push("basic chat only"); }
  if (l.booking_tool && !l.ai_tool) { s += 10; why.push("has booking system, no assistant"); }
  if (!live && l.phone) { s += 10; why.push("phone only / weak site"); }
  if ((l.site_status || "").startsWith("parked") || (l.site_status || "").startsWith("down") || l.site_status === "unreachable") { s += 5; why.push("website broken (website upsell)"); }
  if (!CHAINS.test(l.name)) { s += 10; why.push("independent"); } else { s -= 30; why.push("chain"); }
  if (l.email_check === "can receive mail") { s += 10; why.push("email ok"); }
  else if (l.email_best || l.email) { s += 3; }
  if (l.phone) s += 5;
  if (l.ai_tool && !/mentioned/.test(l.ai_tool)) { s -= 30; why.push("already has AI"); }
  return { score: Math.max(0, Math.min(100, s)), why };
}

function pitch(l) {
  const live = (l.site_status || "").startsWith("live");
  if (!l.website) return "No website listed: offer a simple site with online booking and a chat assistant.";
  if (!live) return "Website looks down or parked: offer to rebuild and host it, with booking built in.";
  if (realTool(l.chat_tool) && !l.ai_tool) return `Keep ${realTool(l.chat_tool)}; we add a 24/7 AI assistant that answers and books after hours.`;
  if (realTool(l.booking_tool)) return `Keep ${realTool(l.booking_tool)}; we add an assistant that answers questions and sends people to your booking page.`;
  if (l.niche === "restaurant") return "Answer booking and function enquiries 24/7 and take table requests online.";
  return "No chat or online booking seen: never miss an enquiry again, with an AI assistant that books 24/7.";
}

for (const l of leads) {
  const { score: s, why } = score(l);
  l.score = s;
  l.band = s >= 70 ? "A (contact now)" : s >= 50 ? "B (contact later or visit)" : "C (park)";
  l.score_reasons = why.join(", ");
  l.pitch_angle = pitch(l);
  l.status = l.status || "new";
}
leads.sort((a, b) => b.score - a.score);
fs.writeFileSync(path.join(DIR, "leads.json"), JSON.stringify(leads, null, 2));

const COLS = ["score", "band", "name", "niche", "category", "full_address", "address_best", "suburb", "postcode", "phone", "website", "site_status", "https",
  "email_best", "email_check", "email_type", "emails_found", "facebook", "instagram", "chat_tool", "ai_tool", "booking_tool", "site_platform", "tech",
  "takes_reservations", "hours", "score_reasons", "pitch_angle", "status", "last_contacted", "next_action", "next_action_date", "notes", "lat", "lon", "id", "source"];
const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
fs.writeFileSync(path.join(DIR, "tracker.csv"), [COLS.join(","), ...leads.map((l) => COLS.map((c) => esc(l[c])).join(","))].join("\n"));

const by = (f) => leads.reduce((m, l) => ((m[f(l)] = (m[f(l)] || 0) + 1), m), {});
const fmt = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `  ${k || "(unknown)"}: ${v}`).join("\n");
const report = [
  `LEAD REPORT  ${new Date().toISOString().slice(0, 10)}`,
  `Total leads: ${leads.length}`,
  `\nBy band:\n${fmt(by((l) => l.band))}`,
  `\nBy niche:\n${fmt(by((l) => l.niche))}`,
  `\nBand A by niche:\n${fmt(by((l) => (l.band.startsWith("A") ? l.niche : "-")))}`.replace(/\n  -: \d+/, ""),
  `\nWebsite status:\n${fmt(by((l) => (l.site_status || "no website").replace(/ \(.*\)/, "")))}`,
  `\nEmail status:\n${fmt(by((l) => l.email_check || "no email"))}`,
  `\nTop 15 leads:\n` + leads.slice(0, 15).map((l) => `  ${l.score}  ${l.name} (${l.category}, ${l.suburb || "?"}) ${l.email_best || l.phone || ""}`).join("\n"),
].join("\n");
fs.writeFileSync(path.join(DIR, "report.txt"), report + "\n");
console.log(report);
