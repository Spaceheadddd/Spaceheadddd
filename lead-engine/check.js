// Lead engine, step 2: check each lead's website is live, collect public emails,
// and note which chat / booking tools the site already uses.
// Usage:  node check.js   (reads leads.json, writes it back plus leads-checked.csv, check-summary.txt)
// No packages needed (Node 18+). Polite: max 4 pages per site, a few sites at a time.

const fs = require("fs");
const path = require("path");

const DIR = __dirname;
const CONCURRENCY = 12;
const TIMEOUT_MS = 12000;
const PAGES = ["", "/contact", "/contact-us", "/about"];
const UA = "Mozilla/5.0 (compatible; local-business-check/0.1)";

// Known tools, matched against page HTML.
const SIGNATURES = {
  chat: { Tidio: /tidio\.co/i, "Tawk.to": /tawk\.to/i, Intercom: /intercom\.io|widget\.intercom/i, Crisp: /crisp\.chat/i,
    LiveChat: /livechatinc\.com/i, HubSpot: /js\.hs-scripts\.com|hubspot/i, Drift: /drift\.com|js\.driftt/i, Zendesk: /zdassets\.com|zopim/i,
    "Facebook chat": /connect\.facebook\.net\/.*customerchat|fb-customerchat/i, Podium: /podium\.com/i, Birdeye: /birdeye\.com/i, Freshchat: /freshchat|wchat\.freshchat/i },
  ai: { Chatbase: /chatbase\.co/i, Voiceflow: /voiceflow\.com/i, Botpress: /botpress/i, Flowise: /flowise/i, "AI assistant (mentioned)": /\bai (assistant|receptionist|chatbot)\b/i },
  booking: { HotDoc: /hotdoc\.com\.au/i, HealthEngine: /healthengine\.com\.au/i, Cliniko: /cliniko\.com/i, Nookal: /nookal\.com/i,
    Halaxy: /halaxy\.com/i, "Jane App": /janeapp\.com/i, Fresha: /fresha\.com/i, Timely: /gettimely\.com|bookings\.gettimely/i,
    Square: /squareup\.com\/appointments|square\.site|book\.squareup/i, Kitomba: /kitomba\.com/i, Setmore: /setmore\.com/i,
    Calendly: /calendly\.com/i, Acuity: /acuityscheduling\.com/i, SimplyBook: /simplybook\.me/i, Booksy: /booksy\.com/i, Mindbody: /mindbodyonline\.com/i,
    OpenTable: /opentable\.com/i, NowBookIt: /nowbookit\.com/i, SevenRooms: /sevenrooms\.com/i, Quandoo: /quandoo/i,
    ResDiary: /resdiary\.com/i, TheFork: /thefork\.com/i, Resy: /resy\.com/i, "Bookings (mentioned)": /book (a|your) table|make a (reservation|booking)|book online|book now/i },
  platform: { Wix: /wix\.com|wixstatic/i, Squarespace: /squarespace/i, WordPress: /wp-content|wordpress/i, Shopify: /cdn\.shopify\.com/i,
    Webflow: /webflow/i, GoDaddy: /godaddy|img1\.wsimg/i, Weebly: /weebly/i },
};

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const JUNK = /(example\.|sentry|wixpress|\.png|\.jpg|\.jpeg|\.gif|\.svg|\.webp|domain\.com|yourname|email\.com|godaddy|squarespace|wordpress\.com|@2x)/i;

function decodeEmails(html) {
  // Undo common obfuscation: &#64; / [at] / (at)
  const h = html.replace(/&#64;|&#x40;/gi, "@").replace(/\s*[\[(]at[\])]\s*/gi, "@").replace(/\s*[\[(]dot[\])]\s*/gi, ".");
  const found = new Set();
  for (const m of h.matchAll(/mailto:([^"'?>\s]+)/gi)) found.add(decodeURIComponent(m[1]).toLowerCase());
  for (const m of h.matchAll(EMAIL_RE)) found.add(m[0].toLowerCase());
  return [...found].filter((e) => !JUNK.test(e) && e.length < 80);
}

function normaliseUrl(u) {
  if (!u) return "";
  u = u.trim();
  if (!/^https?:\/\//i.test(u)) u = "https://" + u;
  try { const x = new URL(u); return `${x.protocol}//${x.host}`; } catch { return ""; }
}

async function get(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const start = Date.now();
  try {
    const r = await fetch(url, { redirect: "follow", signal: ctrl.signal, headers: { "user-agent": UA, accept: "text/html" } });
    const html = (r.headers.get("content-type") || "").includes("html") ? (await r.text()).slice(0, 600000) : "";
    return { ok: r.ok, status: r.status, finalUrl: r.url, html, ms: Date.now() - start };
  } catch (e) {
    return { ok: false, status: 0, error: e.name === "AbortError" ? "timeout" : (e.cause?.code || e.message), ms: Date.now() - start };
  } finally { clearTimeout(t); }
}

// Shop address from the website: schema.org data first, then an "... NSW 2xxx" line.
function findAddress(html) {
  const pick = (re) => (html.match(re) || [])[1]?.trim() || "";
  const street = pick(/"streetAddress"\s*:\s*"([^"]+)"/i), town = pick(/"addressLocality"\s*:\s*"([^"]+)"/i), pc = pick(/"postalCode"\s*:\s*"([^"]+)"/i);
  if (street) return [street, [town, "NSW", pc].filter(Boolean).join(" ")].join(", ");
  const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
  const m = text.match(/((?:Shop|Suite|Unit|Level)?\s*[\d\/-]+[A-Za-z]?\s+[A-Z][A-Za-z' ]{2,40}\s(?:St|Street|Rd|Road|Ave|Avenue|Pde|Parade|Hwy|Highway|Dr|Drive|Pl|Place|Lane|Ln|Blvd|Boulevard|Cres|Crescent|Way|Tce|Terrace)\b[.,]?\s+[A-Za-z' ]{2,30},?\s+NSW,?\s+2\d{3})/);
  return m ? m[1].trim() : "";
}

function detect(html) {
  const out = {};
  for (const [cat, sigs] of Object.entries(SIGNATURES))
    out[cat] = Object.entries(sigs).filter(([, re]) => re.test(html)).map(([name]) => name);
  return out;
}

async function checkLead(lead) {
  const base = normaliseUrl(lead.website);
  const r = { site_checked: new Date().toISOString().slice(0, 10), site_status: "no website", http_status: "", final_url: "", https: "", response_ms: "",
    emails_found: "", email_best: lead.email || "", address_from_site: "", address_best: lead.full_address || "", chat_tool: "", ai_tool: "", booking_tool: "", site_platform: "", pages_checked: 0 };
  if (!base) return { ...lead, ...r };
  // If httpx (probe.js) already found the site isn't live, don't crawl it again.
  if (lead.site_status && !lead.site_status.startsWith("live")) return { ...lead, ...r, site_status: lead.site_status, http_status: lead.http_status ?? "" };

  let home = await get(base);
  if (!home.ok && base.startsWith("https://")) { const alt = await get(base.replace("https://", "http://")); if (alt.ok) home = alt; }
  r.http_status = home.status || home.error || "";
  r.response_ms = home.ms;
  if (!home.ok) {
    r.site_status = lead.site_status || (home.status ? `down (${home.status})` : `unreachable (${home.error})`);
    if ([401, 403, 429].includes(home.status)) r.site_status = "live (blocks automated checks)";
    return { ...lead, ...r };
  }

  r.site_status = lead.site_status || "live";
  r.final_url = home.finalUrl;
  r.https = home.finalUrl.startsWith("https://") ? "yes" : "no";
  const origin = new URL(home.finalUrl).origin;
  let html = home.html; r.pages_checked = 1;
  // Follow the site's own contact / about / booking links first, then fall back to common paths.
  const linked = [...home.html.matchAll(/href=["']([^"'#]+)["'][^>]*>([\s\S]{0,80}?)</gi)]
    .filter(([, href, text]) => /contact|about|book|appointment|reserv|find us|location/i.test(href + " " + text))
    .map(([, href]) => { try { return new URL(href, home.finalUrl); } catch { return null; } })
    .filter((u) => u && u.origin === origin && !/\.(pdf|jpg|png)$/i.test(u.pathname))
    .map((u) => u.href);
  const pages = [...new Set([...linked, ...PAGES.slice(1).map((p) => origin + p)])].slice(0, 4);
  for (const p of pages) {
    const pg = await get(p);
    if (pg.ok && pg.html) { html += "\n" + pg.html; r.pages_checked++; }
  }
  if (html.length < 500) r.site_status = "live (almost empty page)";
  if (/domain (is )?(for sale|parked)|this domain may be for sale|buy this domain/i.test(html)) r.site_status = "parked / for sale";

  const emails = decodeEmails(html);
  const domain = new URL(origin).hostname.replace(/^www\./, "");
  const best = emails.find((e) => e.endsWith("@" + domain)) || emails.find((e) => /^(info|hello|contact|reception|bookings?|admin|enquiries)@/.test(e)) || emails[0] || lead.email || "";
  r.emails_found = emails.join("; ");
  r.email_best = best;

  r.address_from_site = findAddress(html);
  r.address_best = lead.full_address || r.address_from_site;

  const d = detect(html);
  r.chat_tool = d.chat.join("; "); r.ai_tool = d.ai.join("; "); r.booking_tool = d.booking.join("; "); r.site_platform = d.platform.join("; ");
  return { ...lead, ...r };
}

async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0, done = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); if (++done % 25 === 0) console.log(`  checked ${done}/${items.length}`); }
  }));
  return out;
}

function toCSV(rows) {
  const cols = Object.keys(rows[0] || {});
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  return [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
}

function summary(rows) {
  const n = rows.length, pct = (k) => `${k} (${Math.round((100 * k) / (n || 1))}%)`;
  const by = (f) => rows.reduce((m, r) => { for (const v of (f(r) || "").split("; ").filter(Boolean)) m[v] = (m[v] || 0) + 1; return m; }, {});
  const fmt = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `  ${k}: ${v}`).join("\n") || "  (none)";
  const withSite = rows.filter((r) => r.website);
  const lines = [`Leads: ${n}`, `Listed a website: ${pct(withSite.length)}`, `Website live: ${pct(rows.filter((r) => r.site_status.startsWith("live")).length)}`,
    `Website down/unreachable/parked: ${pct(withSite.filter((r) => !r.site_status.startsWith("live")).length)}`,
    `Has an email (any source): ${pct(rows.filter((r) => r.email_best).length)}`,
    `Has a shop address (any source): ${pct(rows.filter((r) => r.address_best).length)}`,
    `Live site with NO chat or AI tool: ${pct(rows.filter((r) => r.site_status.startsWith("live") && !r.chat_tool && !r.ai_tool).length)}`,
    `\nSite status:\n${fmt(by((r) => r.site_status.replace(/\(.*\)/, "").trim()))}`,
    `\nChat tools seen:\n${fmt(by((r) => r.chat_tool))}`, `\nAI tools seen:\n${fmt(by((r) => r.ai_tool))}`,
    `\nBooking tools seen:\n${fmt(by((r) => r.booking_tool))}`, `\nWebsite platforms:\n${fmt(by((r) => r.site_platform))}`];
  for (const niche of [...new Set(rows.map((r) => r.niche))]) {
    const g = rows.filter((r) => r.niche === niche);
    lines.push(`\n[${niche}] ${g.length} leads, ${g.filter((r) => r.site_status.startsWith("live")).length} live sites, ${g.filter((r) => r.email_best).length} with email`);
  }
  return lines.join("\n");
}

(async () => {
  const leads = JSON.parse(fs.readFileSync(path.join(DIR, "leads.json"), "utf8"));
  console.log(`Checking ${leads.filter((l) => l.website).length} websites from ${leads.length} leads...`);
  const rows = await pool(leads, CONCURRENCY, checkLead);
  fs.writeFileSync(path.join(DIR, "leads.json"), JSON.stringify(rows, null, 2));
  fs.writeFileSync(path.join(DIR, "leads-checked.csv"), toCSV(rows));
  const s = summary(rows);
  fs.writeFileSync(path.join(DIR, "check-summary.txt"), s + "\n");
  console.log(s);
})().catch((e) => { console.error(e); process.exit(1); });
