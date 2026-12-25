// Rulebooks: one YAML file per tenant in tenants/. Validated with Zod on load.
const fs = require("fs");
const path = require("path");
const YAML = require("yaml");
const { z } = require("zod");

const Action = z.union([
  z.object({ set_state: z.string() }),
  z.object({ send: z.string() }),
  z.object({ notify: z.string() }),
  z.object({ schedule: z.object({ template: z.string(), after: z.string(), cancel_if_state: z.array(z.string()).default([]) }) }),
  z.object({ cancel_scheduled: z.union([z.literal("all"), z.array(z.string())]) }),
]);
const AgentCfg = z.object({
  enabled: z.boolean().default(true),
  preset: z.string().optional(),
  role: z.string().default("friendly front-desk assistant"),
  facts: z.string().default(""),
  goal: z.string().default("answer questions and book the customer in"),
  actions: z.record(z.enum(["auto", "auto_with_limits", "approve", "never"])).default({}),
  min_confidence: z.number().min(0).max(1).default(0.75),
  handover_topics: z.array(z.string()).default(["complaint", "refund", "legal"]),
  max_turns: z.number().default(80),   // cost guard per chat; real conversations never get near it
  playbook: z.string().optional(),
  persona: z.string().optional(),
});
const Rulebook = z.object({
  tenant: z.string().regex(/^[a-z0-9_-]+$/),
  source_site: z.string().optional(),
  built_at: z.string().optional(),
  name: z.string(),
  niche: z.string().optional(),
  notify: z.object({ email: z.string().email() }).optional(),
  states: z.array(z.string()).min(1),
  templates: z.record(z.object({ subject: z.string(), body: z.string(), promotional: z.boolean().default(false) })),
  events: z.record(z.array(Action)),
  mode: z.enum(["test", "shadow", "live"]).default("test"),
  ai: z.object({ provider: z.string().optional(), model: z.string().optional(), key_env: z.string().optional(), fallback: z.array(z.string()).optional() }).default({}),
  booking: z.object({
    require_fields: z.array(z.string()).optional(),
    reminder_hours: z.number().min(0).max(168).default(24),
    timezone: z.string().default("Australia/Sydney"),
    hours: z.record(z.string()),                        // { mon: "09:00-17:00", sun: "closed" }
    services: z.record(z.object({ name: z.string(), minutes: z.number().int().positive(), price: z.number().optional(), deposit: z.number().optional() })).default({}),
    staff: z.array(z.object({ id: z.string(), name: z.string(), services: z.array(z.string()).optional(), hours: z.record(z.string()).optional(), away: z.array(z.string()).optional() })).min(1),
    closed_dates: z.array(z.string()).default([]),       // public holidays, closures
    slot_minutes: z.number().int().positive().default(15),
    buffer_minutes: z.number().int().min(0).default(0),
    min_notice_minutes: z.number().int().min(0).default(30),
    walk_ins: z.boolean().default(true),
    ical_token: z.string().optional(),
    require_verification: z.boolean().default(false),   // online/AI bookings stay "pending" until the customer clicks the email link
    cancellation_hours: z.number().min(0).optional(),   // notice needed; later cancellations are flagged as late
    max_bookings_per_customer_per_day: z.number().int().positive().default(3),
  }).optional(),
  catalog: z.any().optional(),          // menu: { sample, currency, categories: [{ name, items: [{ id, name, price|price_from, minutes, description, benefits, options, deposit }] }] }
  catalog_file: z.string().optional(),  // or load the business's own JSON/CSV
  widget: z.object({ domains: z.array(z.string()).default([]), colour: z.string().optional() }).optional(), // sites allowed to embed the chat
  faqs: z.array(z.object({ q: z.string(), a: z.string() })).default([]),
  // Who we are: used for welcomes and "tell me about you" questions.
  about: z.object({ tagline: z.string().optional(), who: z.string().optional(), what: z.string().optional(), why: z.string().optional(), team: z.string().optional(),
    approach: z.string().optional(), different: z.array(z.string()).optional(), for_who: z.string().optional(), first_visit: z.string().optional(), location: z.string().optional(), sample: z.boolean().optional() }).optional(),
  policies: z.record(z.string()).optional(),   // cancellation, late_cancellation_fee, deposit, parking ...
  billing: z.record(z.union([z.string(), z.boolean()])).optional(), // health funds, HICAPS, Medicare, bulk billing, NDIS, DVA ...
  limits: z.record(z.number()).optional(),
  payments_enabled: z.boolean().default(false),
  ordering: z.object({ pickup: z.boolean().default(true), dine_in: z.boolean().default(false), delivery: z.boolean().default(false), delivery_fee: z.number().default(0), min_order: z.number().default(0), delivery_suburbs: z.array(z.string()).optional(), prep_minutes: z.number().default(20) }).optional(),
  agent: AgentCfg.optional(),
  agents: z.record(AgentCfg).default({}),
  compliance: z.object({ consent_required: z.boolean().default(true), retention_days: z.number().int().min(30).default(730) }).default({}),
}).superRefine((r, ctx) => {
  for (const [ev, acts] of Object.entries(r.events))
    for (const a of acts) {
      const t = a.send || a.schedule?.template;
      if (t && !r.templates[t]) ctx.addIssue({ code: "custom", message: `event ${ev}: template "${t}" not defined` });
      if (a.set_state && !r.states.includes(a.set_state)) ctx.addIssue({ code: "custom", message: `event ${ev}: state "${a.set_state}" not in states` });
      if (a.schedule && !parseDuration(a.schedule.after)) ctx.addIssue({ code: "custom", message: `event ${ev}: bad duration "${a.schedule.after}"` });
    }
});

function parseDuration(s) {
  const m = /^(\d+)\s*(s|m|h|d)$/.exec(String(s).trim());
  return m ? +m[1] * { s: 1e3, m: 6e4, h: 36e5, d: 864e5 }[m[2]] : 0;
}

function render(text, vars) {
  return String(text).replace(/{{\s*([\w.]+)\s*}}/g, (_, k) => k.split(".").reduce((o, p) => (o ?? {})[p], vars) ?? "");
}

function loadAll(dir) {
  const books = {};
  const files = fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
  const demos = path.join(dir, "demos");
  if (fs.existsSync(demos)) files.push(...fs.readdirSync(demos).filter((f) => /\.ya?ml$/.test(f)).map((f) => path.join("demos", f)));
  for (const f of files) {
    const raw = YAML.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    const { applyPresets } = require("./agents");
    const parsed = Rulebook.safeParse(applyPresets(raw));
    if (!parsed.success) throw new Error(`Rulebook ${f} is invalid:\n` + parsed.error.issues.map((i) => ` - ${i.path.join(".")} ${i.message}`).join("\n"));
    const b = parsed.data;
    if (b.agent && b.agent.enabled && !Object.keys(b.agents).length) b.agents = { default: b.agent };
    const cat = require("./catalog");
    if (b.catalog_file) b.catalog = cat.loadFile(path.resolve(dir, b.catalog_file));
    if (b.catalog === "sample") b.catalog = cat.sampleFor(b.niche || "");
    if (!b.about && b.catalog?.sample) b.about = cat.sampleAbout(b.niche || "", b.name);
    if (b.billing === undefined && b.catalog?.sample && /clinic|physio|podiat|chiro|health/.test(b.niche || "")) b.billing = { ...cat.SAMPLE_BILLING.clinic, note: "sample - confirm with the business" };
    if (b.booking && b.catalog && !Object.keys(b.booking.services).length) b.booking.services = cat.servicesFromCatalog(b.catalog);
    if (b.booking && !Object.keys(b.booking.services).length) throw new Error(`Rulebook ${f}: booking needs services (or a catalog with minutes)`);
    if (f.startsWith("demos")) b.private_demo = true; // built from a real business's website: never listed publicly
    books[b.tenant] = b;
  }
  return books;
}

module.exports = { loadAll, parseDuration, render, Rulebook };
