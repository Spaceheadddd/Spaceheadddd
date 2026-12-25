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
      { id: "relax_60", name: "Relaxation massage (60 min)", price: 110, minutes: 60,
        description: "Slow, flowing full-body massage with warm aromatherapy oil",
        includes: ["choice of oil (lavender, eucalyptus or unscented)", "full body: back, neck, shoulders, arms, legs, feet", "warm towels and herbal tea after"],
        best_for: "switching off, stress, sleep, a treat", feel: "gentle to medium pressure, very calming",
        options: [{ name: "Upgrade to 90 minutes", price: 45 }, { name: "Hot stones", price: 20 }, { name: "Scalp massage add-on", price: 15 }] },
      { id: "remedial_60", name: "Remedial massage (60 min)", price: 120, minutes: 60,
        description: "Firmer, targeted massage by a qualified remedial therapist",
        includes: ["quick chat about where you're tight", "focused work on problem areas (neck, shoulders, lower back)", "stretching and trigger-point work"],
        best_for: "tight shoulders, desk posture, sport, recurring tension", feel: "medium to firm, you choose the pressure",
        benefits: ["eases tight, sore muscles", "can be claimed with most private health extras on the spot (HICAPS)"],
        options: [{ name: "Upgrade to 90 minutes", price: 50 }, { name: "Hot stones", price: 20 }, { name: "Cupping", price: 20 }] } ] },
    { name: "Packages", items: [
      { id: "pamper", name: "Pamper package (massage + facial)", price: 220, minutes: 120,
        description: "Our most popular half-day treat",
        includes: ["60 min relaxation massage", "45 min hydrating facial", "foot soak on arrival", "herbal tea and a light snack"],
        best_for: "birthdays, a well-earned break, gifting", feel: "fully relaxing from start to finish", saves: 35 },
      { id: "couples", name: "Couples massage (60 min)", price: 230, minutes: 60,
        description: "Side-by-side relaxation massages in our double room",
        includes: ["two therapists at the same time", "private double room", "a glass of bubbles or kombucha each after"],
        best_for: "anniversaries, date day, mother and daughter, best friends" },
      { id: "mum_to_be", name: "Pregnancy massage (60 min)", price: 125, minutes: 60,
        description: "Side-lying massage with pregnancy cushions, for second and third trimester",
        includes: ["supportive side-lying position", "focus on back, hips and swollen feet"], best_for: "mums-to-be from 13 weeks" },
      { id: "voucher", name: "Gift voucher", price_from: 50, minutes: 0,
        description: "Any amount or any treatment, emailed instantly, valid 3 years", best_for: "birthdays, Mother's Day, thank-yous" } ] } ],
  clinic: [
    { name: "Appointments", items: [
      { id: "initial", name: "Initial assessment", price: 95, minutes: 45, benefits: ["full assessment of the problem", "a clear treatment plan", "hands-on treatment in the first session"] },
      { id: "standard", name: "Standard consultation", price: 80, minutes: 30 },
      { id: "extended", name: "Extended consultation", price: 110, minutes: 60 } ] } ],
  hair: [
    { name: "Cuts & styling", items: [
      { id: "womens_cut", name: "Women's cut & blow-dry", price: 85, minutes: 60, description: "Consult, wash, cut and blow-dry finish", best_for: "a refresh or a new shape" },
      { id: "mens_cut", name: "Men's cut", price: 40, minutes: 30 },
      { id: "blowdry", name: "Blow-dry", price: 55, minutes: 45, best_for: "events, weekends, just because" } ] },
    { name: "Colour", items: [
      { id: "regrowth", name: "Regrowth colour", price_from: 110, minutes: 90, description: "Roots touched up to match" },
      { id: "foils", name: "Half head foils", price_from: 160, minutes: 120, description: "Brightening highlights with toner", includes: ["toner", "treatment", "blow-dry"] },
      { id: "balayage", name: "Balayage", price_from: 260, minutes: 180, description: "Soft, hand-painted, lived-in colour that grows out gently", best_for: "low-maintenance colour", feel: "a big but natural change" },
      { id: "colour_consult", name: "Colour consultation + strand test", price: 0, minutes: 15, description: "Free chat and strand test before big colour changes" } ] } ],
  brows: [
    { name: "Brows", items: [
      { id: "brow_shape", name: "Brow wax & shape", price: 30, minutes: 20 },
      { id: "brow_tint", name: "Brow shape + tint", price: 45, minutes: 30, description: "Shape plus tint for fuller-looking brows", feel: "quick, lasts 3-4 weeks" },
      { id: "brow_lami", name: "Brow lamination", price: 85, minutes: 45, description: "Brushed-up, fluffy, set-in-place brows", includes: ["lamination", "shape", "tint", "nourishing serum"], best_for: "unruly or sparse brows", feel: "lasts 6-8 weeks" } ] },
    { name: "Lashes", items: [
      { id: "lash_lift", name: "Lash lift + tint", price: 90, minutes: 60, description: "Lifts and darkens your natural lashes", feel: "no extensions, lasts 6-8 weeks", best_for: "low-maintenance lashes" },
      { id: "classic_ext", name: "Classic lash extensions (full set)", price: 140, minutes: 90, options: [{ name: "Infill (2-3 weeks)", price: 70 }] } ] } ],
  dental: [
    { name: "General", items: [
      { id: "checkup", name: "Check-up, scale & clean", price: 230, minutes: 45, description: "Exam, clean, polish, and x-rays if needed", benefits: ["usually covered by health fund extras, often with little or no gap"] },
      { id: "emergency", name: "Emergency appointment", price_from: 120, minutes: 30, description: "Same-day where possible for pain or a broken tooth" },
      { id: "kids", name: "Children's check-up", price: 0, minutes: 30, description: "Eligible children may be covered by the Child Dental Benefits Schedule (CDBS)" } ] },
    { name: "Cosmetic", items: [
      { id: "whitening", name: "Teeth whitening", price_from: 450, minutes: 60 },
      { id: "consult", name: "Cosmetic consultation", price: 0, minutes: 20 } ] } ],
  vet: [
    { name: "Appointments", items: [
      { id: "consult", name: "Consultation", price: 95, minutes: 20, description: "Full check over and a chat about any concerns" },
      { id: "vaccination", name: "Vaccination + health check", price: 110, minutes: 20, description: "Annual vaccination with a nose-to-tail check" },
      { id: "puppy", name: "Puppy/kitten first visit", price: 80, minutes: 30, includes: ["first vaccination", "microchip check", "diet and training tips"] },
      { id: "desex", name: "Desexing (admit and pick up same day)", price_from: 300, minutes: 30, description: "Pre-anaesthetic chat at drop-off" },
      { id: "dental", name: "Pet dental assessment", price: 70, minutes: 20 } ] } ],
  restaurant: [
    { name: "Mains", items: [
      { id: "burger", name: "Classic beef burger", price: 22, description: "Wagyu patty, cheddar, pickles, house sauce, brioche bun", options: [{ name: "Add bacon", price: 4 }, { name: "Gluten-free bun", price: 3 }] },
      { id: "fish", name: "Beer-battered fish and chips", price: 26, description: "Local flathead, chips, salad, tartare" },
      { id: "tacos", name: "Pulled pork tacos (3)", price: 21, description: "Slaw, chipotle mayo, pickled onion" },
      { id: "veg_bowl", name: "Roast veg and halloumi bowl", price: 20, description: "Vegetarian, gluten-free" },
      { id: "pizza", name: "Margherita pizza", price: 19, options: [{ name: "Gluten-free base", price: 4 }, { name: "Extra mozzarella", price: 3 }] } ] },
    { name: "Sides and drinks", items: [
      { id: "chips", name: "Chips with aioli", price: 9 },
      { id: "salad", name: "Garden salad", price: 8 },
      { id: "soft", name: "Soft drink", price: 5 },
      { id: "brownie", name: "Chocolate brownie with ice cream", price: 12 } ] },
    { name: "Group menu", items: [{ id: "banquet", name: "Share banquet (per person, min 4)", price: 49, description: "Chef's selection of 5 share plates plus dessert" }] },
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
  const k = /barber/.test(niche) ? "barber" : /hair/.test(niche) ? "hair" : /brow|lash/.test(niche) ? "brows" : /dent/.test(niche) ? "dental" : /vet|animal/.test(niche) ? "vet" : /beauty|skin|salon/.test(niche) ? "beauty" : /spa|wellness|massage/.test(niche) ? "spa" : /clinic|physio|podiat|chiro|health|dental|vet/.test(niche) ? "clinic" : /restaurant|cafe/.test(niche) ? "restaurant" : "barber";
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
      for (const i of c.items) {
        out.push(`  * ${i.name}: ${priceText(i)}${i.minutes ? `, ${i.minutes} min` : ""}${i.description ? ` - ${i.description}` : ""}`);
        if (i.includes) out.push(`      includes: ${i.includes.join("; ")}`);
        if (i.best_for) out.push(`      best for: ${i.best_for}`);
        if (i.feel) out.push(`      feels like: ${i.feel}`);
        if (i.benefits) out.push(`      benefits: ${i.benefits.join("; ")}`);
        if (i.saves) out.push(`      value: saves $${i.saves} vs booking separately`);
        if (i.options) out.push(`      add-ons: ${i.options.map((o) => `${o.name} +${money(o.price)}`).join("; ")}`);
        if (i.deposit) out.push(`      deposit: ${money(i.deposit)}`);
      }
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
