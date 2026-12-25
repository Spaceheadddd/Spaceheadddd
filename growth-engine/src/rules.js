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
const Rulebook = z.object({
  tenant: z.string().regex(/^[a-z0-9_-]+$/),
  name: z.string(),
  niche: z.string().optional(),
  notify: z.object({ email: z.string().email() }).optional(),
  states: z.array(z.string()).min(1),
  templates: z.record(z.object({ subject: z.string(), body: z.string(), promotional: z.boolean().default(false) })),
  events: z.record(z.array(Action)),
  mode: z.enum(["test", "shadow", "live"]).default("test"),
  ai: z.object({ provider: z.string().optional(), model: z.string().optional(), key_env: z.string().optional(), fallback: z.array(z.string()).optional() }).default({}),
  agent: z.object({
    enabled: z.boolean().default(false),
    role: z.string().default("friendly front-desk assistant"),
    facts: z.string().default(""),
    goal: z.string().default("answer questions and book the customer in"),
    actions: z.record(z.enum(["auto", "auto_with_limits", "approve", "never"])).default({}),
    min_confidence: z.number().min(0).max(1).default(0.75),
    handover_topics: z.array(z.string()).default(["complaint", "refund", "legal"]),
    max_turns: z.number().default(12),
  }).default({}),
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
  for (const f of fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f))) {
    const parsed = Rulebook.safeParse(YAML.parse(fs.readFileSync(path.join(dir, f), "utf8")));
    if (!parsed.success) throw new Error(`Rulebook ${f} is invalid:\n` + parsed.error.issues.map((i) => ` - ${i.path.join(".")} ${i.message}`).join("\n"));
    books[parsed.data.tenant] = parsed.data;
  }
  return books;
}

module.exports = { loadAll, parseDuration, render, Rulebook };
