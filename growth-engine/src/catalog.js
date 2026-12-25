// Menu / catalogue: products, services, packages, options, prices, FAQs, policies and (for clinics) billing info.
// A demo can use sample prices for the niche (clearly marked) or load the business's own (JSON or CSV).
const fs = require("fs");

const SAMPLES = {
  barber: [
    { name: "Haircuts", items: [
      { id: "skin_fade", name: "Skin fade", price: 40, minutes: 30, description: "Fade blended to skin, scissor work on top, hot towel finish" },
      { id: "classic_cut", name: "Classic cut", price: 35, minutes: 30 },
      { id: "kids_cut", name: "Kids cut (under 12)", price: 25, minutes: 20 } ] },
    { name: "Beard", items: [
      { id: "beard_trim", name: "Beard trim", price: 20, minutes: 15, options: [{ name: "Hot towel shave add-on", price: 15 }] },
      { id: "cut_beard", name: "Cut + beard combo", price: 55, minutes: 45, description: "Most popular" } ] } ],
  beauty: [
    { name: "Facials", items: [
      { id: "express_facial", name: "Express facial", price: 75, minutes: 30 },
      { id: "signature_facial", name: "Signature facial", price: 140, minutes: 60, benefits: ["deep cleanse", "skin analysis", "tailored home-care plan"] } ] },
    { name: "Skin treatments", items: [
      { id: "peel", name: "Professional peel", price_from: 120, minutes: 45 },
      { id: "microneedling", name: "Microneedling", price_from: 250, minutes: 60, description: "Course of 3 recommended", options: [{ name: "Pack of 3", price: 660 }] } ] } ],
  spa: [
    { name: "Massage", items: [
      { id: "relax_60", name: "Relaxation massage (60 min)", price: 110, minutes: 60, options: [{ name: "90 minutes", price: 155 }, { name: "Hot stones", price: 20 }] },
      { id: "remedial_60", name: "Remedial massage (60 min)", price: 120, minutes: 60, benefits: ["targets tight or sore muscles", "may be claimable with private health extras"] } ] },
    { name: "Packages", items: [
      { id: "pamper", name: "Pamper package (massage + facial)", price: 220, minutes: 120 },
      { id: "couples", name: "Couples massage (60 min)", price: 230, minutes: 60 },
      { id: "voucher", name: "Gift voucher", price_from: 50, minutes: 0 } ] } ],
  clinic: [
    { name: "Appointments", items: [
      { id: "initial", name: "Initial assessment", price: 95, minutes: 45, benefits: ["full assessment of the problem", "a clear treatment plan", "hands-on treatment in the first session"] },
      { id: "standard", name: "Standard consultation", price: 80, minutes: 30 },
      { id: "extended", name: "Extended consultation", price: 110, minutes: 60 } ] } ],
  restaurant: [
    { name: "Bookings", items: [
      { id: "table", name: "Table booking", price: 0, minutes: 90 },
      { id: "group", name: "Group booking (8+)", price: 0, minutes: 120, description: "Set menu available" } ] } ],
};
const SAMPLE_BILLING = {
  clinic: { health_funds: "Most major health funds accepted", hicaps: true, medicare: "Medicare rebates with a GP care plan (CDM/EPC) referral", bulk_billing: false, ndis: "NDIS self- and plan-managed participants welcome", dva: "DVA accepted with a referral" },
};
const SAMPLE_FAQS = {
  default: [{ q: "Do you take walk-ins?", a: "Yes when we have a free spot, but booking guarantees your time." }, { q: "How do I pay?", a: "Card, cash or tap on the day." }],
};

function sampleFor(niche) {
  const k = /barber|hair/.test(niche) ? "barber" : /beauty|skin|salon/.test(niche) ? "beauty" : /spa|wellness|massage/.test(niche) ? "spa" : /clinic|physio|podiat|chiro|health|dental|vet/.test(niche) ? "clinic" : /restaurant|cafe/.test(niche) ? "restaurant" : "barber";
  return { sample: true, currency: "AUD", categories: SAMPLES[k] };
}

// Load the business's own menu: JSON in the catalog shape, or CSV with columns category,name,price,minutes,description
function loadFile(file) {
  const raw = fs.readFileSync(file, "utf8");
  if (file.endsWith(".json")) return JSON.parse(raw);
  const [head, ...rows] = raw.trim().split(/\r?\n/); const cols = head.split(",").map((c) => c.trim().toLowerCase());
  const cats = {};
  for (const r of rows) {
    const v = r.split(",").map((x) => x.trim()); const o = Object.fromEntries(cols.map((c, i) => [c, v[i]]));
    (cats[o.category || "Services"] ||= []).push({ id: (o.id || o.name).toLowerCase().replace(/[^a-z0-9]+/g, "_"), name: o.name, price: o.price ? +o.price : undefined, minutes: o.minutes ? +o.minutes : undefined, description: o.description });
  }
  return { sample: false, currency: "AUD", categories: Object.entries(cats).map(([name, items]) => ({ name, items })) };
}

const money = (n) => (n === 0 ? "free" : `$${Number(n).toFixed(Number.isInteger(n) ? 0 : 2)}`);
function items(catalog) { return (catalog?.categories || []).flatMap((c) => c.items.map((i) => ({ ...i, category: c.name }))); }
function priceText(i) { return i.price != null ? money(i.price) : i.price_from != null ? `from ${money(i.price_from)}` : "price on request"; }

// Text block for the AI prompt.
function describe(book) {
  const cat = book.catalog, out = [];
  if (cat) {
    out.push(`MENU${cat.sample ? " (SAMPLE PRICES for this demo - say prices are examples if asked)" : ""}:`);
    for (const c of cat.categories) {
      out.push(`- ${c.name}:`);
      for (const i of c.items) out.push(`  * ${i.name}: ${priceText(i)}${i.minutes ? `, ${i.minutes} min` : ""}${i.description ? ` - ${i.description}` : ""}${i.benefits ? ` (benefits: ${i.benefits.join(", ")})` : ""}${i.options ? ` [options: ${i.options.map((o) => `${o.name} +${money(o.price)}`).join(", ")}]` : ""}${i.deposit ? ` [deposit ${money(i.deposit)}]` : ""}`);
    }
  }
  const b = book.billing;
  if (b) out.push("BILLING / INSURANCE:", ...Object.entries(b).map(([k, v]) => `- ${k.replace(/_/g, " ")}: ${v === true ? "yes" : v === false ? "no" : v}`));
  const p = book.policies;
  if (p) out.push("POLICIES:", ...Object.entries(p).map(([k, v]) => `- ${k.replace(/_/g, " ")}: ${v}`));
  if (book.faqs?.length) out.push("FAQS:", ...book.faqs.map((f) => `- Q: ${f.q} A: ${f.a}`));
  return out.join("\n");
}

// Quick-reply buttons for the chat ("menu options").
function menuOptions(book, category) {
  const cat = book.catalog; if (!cat) return [];
  if (!category) return cat.categories.map((c) => c.name);
  const c = cat.categories.find((x) => x.name.toLowerCase() === String(category).toLowerCase());
  return c ? c.items.map((i) => `${i.name} - ${priceText(i)}`) : cat.categories.map((x) => x.name);
}

// Booking services from the menu (items with minutes), so the calendar and the menu never disagree.
function servicesFromCatalog(catalog) {
  return Object.fromEntries(items(catalog).filter((i) => i.minutes > 0).map((i) => [i.id, { name: i.name, minutes: i.minutes, price: i.price ?? i.price_from, deposit: i.deposit }]));
}

module.exports = { sampleFor, loadFile, describe, menuOptions, items, priceText, servicesFromCatalog, SAMPLE_BILLING, SAMPLE_FAQS };
