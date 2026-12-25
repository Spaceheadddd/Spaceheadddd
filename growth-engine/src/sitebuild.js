// Website -> tuned receptionist. Reads a business's own public website, pulls out the facts a receptionist needs
// (services, prices, hours, address, phone, booking link), and writes a demo rulebook in tenants/demos/ (test mode).
// Usage: node src/sitebuild.js <url> [name] [niche]      e.g. node src/sitebuild.js https://example.com.au "Example Barber" barber
const fs = require("fs");
const path = require("path");
const YAML = require("yaml");
const { complete } = require("./ai");

const UA = { "user-agent": "Mozilla/5.0 (compatible; demo-builder/0.1)" };
const BOOKING_TOOLS = /(fresha|timely|cliniko|nookal|halaxy|setmore|square\.site|squareup|calendly|acuityscheduling|vagaro|simplybook|opentable|nowbookit|sevenrooms|quandoo|resdiary|bookwell|kitomba|shortcuts|hotdoc|healthengine)\.\w+/i;
const DAYS = "(mon|tue|wed|thu|fri|sat|sun)[a-z]*";

async function get(url) {
  try {
    const r = await fetch(url, { headers: UA, redirect: "follow", signal: AbortSignal.timeout(15000) });
    const type = r.headers.get("content-type") || "";
    return r.ok && type.includes("html") ? { url: r.url, html: await r.text() } : null;
  } catch { return null; }
}

function toText(html) {
  return html.replace(/<(script|style|noscript|svg|iframe)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr|section|article)>/gi, "\n").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#0?36;|&dollar;/g, "$").replace(/&#\d+;|&\w+;/g, " ")
    .split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter((l) => l.length > 1).join("\n");
}

function uniq(a) { return [...new Set(a.map((x) => x.trim()).filter(Boolean))]; }

function extract(pages) {
  const all = pages.map((p) => p.text).join("\n");
  const lines = all.split("\n");
  const html = pages.map((p) => p.html).join("\n");
  const phone = (all.match(/(\(0\d\)\s?\d{4}\s?\d{4}|0\d\s?\d{4}\s?\d{4}|04\d{2}\s?\d{3}\s?\d{3}|\+61\s?\d[\d\s]{8,11}|1[38]00\s?\d{3}\s?\d{3})/) || [])[0] || "";
  const email = (html.match(/mailto:([^"'?\s>]+)/i) || all.match(/[\w.+-]+@[\w-]+\.[\w.]+/) || [])[1 - (html.match(/mailto:/i) ? 0 : 1)] || "";
  const flat = all.replace(/\n/g, ", ");
  const address = (flat.match(/\d+[A-Za-z]?(\/\d+)?\s[\w' .-]{2,40}(street|st|road|rd|avenue|ave|parade|pde|drive|dr|lane|ln|highway|hwy|place|pl|terrace|tce|boulevard|blvd|way|crescent|cres)\b[,\s]+[A-Za-z' ]{3,30},?\s(NSW|New South Wales),?\s?\d{4}/i) || [])[0]?.replace(/,\s*,/g, ",") || "";
  const hours = uniq(lines.filter((l) => (new RegExp(`\\b${DAYS}\\b`, "i").test(l) || /\bopen\b|hours/i.test(l)) && /(\d{1,2}([:.]\d{2})?\s?(am|pm)|closed)/i.test(l) && l.length < 120)).slice(0, 10);
  const prices = uniq(lines.filter((l) => /\$\s?\d{2,4}(\.\d{2})?/.test(l) && l.length < 140 && !/shipping|delivery|gift card|voucher|orders? over|afterpay|zip pay|subscribe|newsletter|dismiss/i.test(l))).slice(0, 30);
  const headings = uniq([...html.matchAll(/<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>/gi)].map((m) => toText(m[1]))).filter((h) => h.length > 2 && h.length < 60 && !/cookie|subscribe|newsletter|follow us|copyright|^@|comments|^\d+\.|contact|address|phone|locations?:?$/i.test(h)).slice(0, 20);
  const booking = (html.match(new RegExp(`https?://[^"'\\s>]*${BOOKING_TOOLS.source}[^"'\\s>]*`, "i")) || [])[0] || "";
  const about = lines.filter((l) => l.length > 80 && l.length < 400 && !/cookie|privacy|copyright|©/i.test(l)).slice(0, 4);
  return { phone, email, address, hours, prices, headings, booking, about };
}

function factsText(name, url, x) {
  return [
    `Business: ${name}. Website: ${url}`,
    x.address && `Address: ${x.address}`,
    x.phone && `Phone: ${x.phone}`,
    x.email && `Email: ${x.email}`,
    x.hours.length && `Hours: ${x.hours.join("; ")}`,
    x.headings.length && `Services and sections on the website: ${x.headings.join("; ")}`,
    x.prices.length && `Prices from the website: ${x.prices.join("; ")}`,
    x.booking ? `Booking: online at ${x.booking}` : "Booking: no online booking found; take the customer's name, preferred day and time, and say the team will confirm.",
    x.about.length && `About: ${x.about.join(" ")}`,
  ].filter(Boolean).join("\n");
}

async function build(url, { name, niche = "general", db, outDir = path.join(__dirname, "..", "tenants", "demos"), useAI = true } = {}) {
  const home = await get(url);
  if (!home) throw new Error(`could not load ${url}`);
  const origin = new URL(home.url).origin;
  const links = [...home.html.matchAll(/href=["']([^"'#]+)["'][^>]*>([\s\S]{0,80}?)</gi)]
    .filter(([, h, t]) => /contact|about|service|price|pricing|menu|treatment|book|hours|team|faq/i.test(h + " " + t))
    .map(([, h]) => { try { return new URL(h, home.url); } catch { return null; } })
    .filter((u) => u && u.origin === origin && !/\.(pdf|jpe?g|png|webp)$/i.test(u.pathname)).map((u) => u.href.split("#")[0]);
  const pages = [{ ...home, text: toText(home.html) }];
  for (const l of uniq(links).filter((l) => l !== home.url).slice(0, 6)) { const p = await get(l); if (p) pages.push({ ...p, text: toText(p.html) }); }

  name = name || (home.html.match(/<title[^>]*>([^<|–-]+)/i) || [])[1]?.trim() || new URL(url).hostname;
  const x = extract(pages);
  let facts = factsText(name, home.url, x);

  // Optional: let the AI tidy the raw facts (only uses what was found; marked as such).
  if (useAI && db && !process.env.AI_FORCE) {
    try {
      const r = await complete(db, "demo-builder", {}, [
        { role: "system", content: "Rewrite these website facts into a short, accurate fact sheet for a receptionist. Use ONLY the given text. Keep every price, time, address and link exactly. No invented details." },
        { role: "user", content: facts + "\n\nRaw page text:\n" + pages.map((p) => p.text).join("\n").slice(0, 12000) }], "demo-build");
      if (r.text && r.text.length > 100) facts = r.text.trim();
    } catch { /* keep extracted facts */ }
  }

  const slug = "demo-" + name.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  const book = {
    tenant: slug, name, niche, mode: "test", source_site: home.url, built_at: new Date().toISOString(),
    agents: { receptionist: { preset: "receptionist", facts } },
    catalog: "sample",
    ...(/restaurant|cafe/.test(niche || "") ? { ordering: { pickup: true, dine_in: true, delivery: true, delivery_fee: 6, min_order: 30, prep_minutes: 25 }, payments_enabled: true } : {}),
    ...(/restaurant|cafe/.test(niche || "") ? {} : { payments_enabled: true, booking: { hours: { mon: "09:00-17:30", tue: "09:00-17:30", wed: "09:00-19:00", thu: "09:00-19:00", fri: "09:00-17:00", sat: "08:30-12:30", sun: "closed" },
      staff: [{ id: "a", name: "Alex" }, { id: "b", name: "Jordan" }], cancellation_hours: 24, closed_dates: ["2026-12-25", "2026-12-26", "2027-01-01", "2027-01-26"] },
      policies: { cancellation: "Please give 24 hours notice to cancel or change (sample policy for this demo)." } }),
    states: ["new", "captured", "chatting", "booked", "completed", "lost"],
    templates: { booking_request: { subject: "Booking request received, {{name}}", body: "Thanks {{name}}, we've noted {{time}}. The team will confirm shortly." } },
    events: { "booking.created": [{ set_state: "booked" }, { send: "booking_request" }], "agent.handover": [{ set_state: "chatting" }] },
    compliance: { consent_required: true },
  };
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, slug + ".yaml");
  fs.writeFileSync(file, "# Demo receptionist built from the business's public website. Test mode: nothing is sent.\n" + YAML.stringify(book).replace(/^source_site:.*$\n?|^built_at:.*$\n?/gm, ""));
  return { slug, file, name, pages: pages.length, found: { phone: !!x.phone, email: !!x.email, address: !!x.address, hours: x.hours.length, prices: x.prices.length, services: x.headings.length, booking: x.booking || null }, facts };
}
module.exports = { build, extract, toText };

if (require.main === module) {
  const [url, name, niche] = process.argv.slice(2);
  build(url, { name, niche, db: require("./db").open(process.env.DB_FILE || "engine.db") }).then((r) => { console.log(JSON.stringify({ ...r, facts: undefined }, null, 1)); console.log("\nFacts:\n" + r.facts); }).catch((e) => { console.error(e.message); process.exit(1); });
}
