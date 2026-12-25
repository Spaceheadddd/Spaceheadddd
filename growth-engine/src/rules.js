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
  max_turns: z.number().default(12),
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
    timezone: z.string().default("Australia/Sydney"),
    hours: z.record(z.string()),                        // { mon: "09:00-17:00", sun: "closed" }
    services: z.record(z.object({ name: z.string(), minutes: z.number().int().positive(), price: z.number().optional() })),
    staff: z.array(z.object({ id: z.string(), name: z.string(), services: z.array(z.string()).optional(), hours: z.record(z.string()).optional(), away: z.array(z.string()).optional() })).min(1),
    closed_dates: z.array(z.string()).default([]),       // public holidays, closures
    slot_minutes: z.number().int().positive().default(15),
    buffer_minutes: z.number().int().min(0).default(0),
    min_notice_minutes: z.number().int().min(0).default(30),
    walk_ins: z.boolean().default(true),
    ical_token: z.string().optional(),
  }).optional(),
  agent: AgentCfg.optional(),
  agents: z.record(AgentCfg).default({}),
  compliance: z.object({ consent_required: z.boolean().default(true) }).default({}),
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
    books[b.tenant] = b;
  }
  return books;
}

module.exports = { loadAll, parseDuration, render, Rulebook };
