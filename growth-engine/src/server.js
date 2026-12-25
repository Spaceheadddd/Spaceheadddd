// API server (Hono). Every route except /health and public forms needs an API key: "authorization: Bearer ge_..."
const path = require("path");
const crypto = require("crypto");
const { Hono } = require("hono");
const { serve } = require("@hono/node-server");
const { z } = require("zod");
const { open, hash } = require("./db");
const { loadAll } = require("./rules");
const { createEngine, publicContact } = require("./engine");
const { createAgent } = require("./agent");
const { createBookings } = require("./bookings");
const { createPayments } = require("./payments");
const { simulate } = require("./simulate");
const { globalMode, tenantMode } = require("./mode");

function createApp({ db = open(), tenantsDir = path.join(__dirname, "..", "tenants"), adminToken = process.env.ADMIN_TOKEN } = {}) {
  const books = loadAll(tenantsDir);
  for (const b of Object.values(books)) db.prepare("INSERT OR IGNORE INTO tenants (id, name) VALUES (?, ?)").run(b.tenant, b.name);
  const engine = createEngine(db, books);
  const bookings = createBookings(db, books, engine);
  const payments = createPayments(db, books, engine);
  const agent = createAgent(db, engine, books, bookings, payments);
  const ipOf = (c) => c.req.header("cf-connecting-ip") || c.req.header("x-forwarded-for")?.split(",")[0].trim() || "local";
  const app = new Hono();

  app.onError((err, c) => err.name === "ZodError" ? c.json({ error: "invalid input", issues: err.issues }, 400) : c.json({ error: err.message, ...(err.alternatives ? { alternatives: err.alternatives } : {}) }, err.status || 500));
  app.get("/health", (c) => c.json({ ok: true, mode: globalMode(), tenants: Object.keys(books) }));

  // Admin: create an API key for a connected app (protected by ADMIN_TOKEN).
  app.post("/admin/tenants/:tenant/keys", async (c) => {
    if (!adminToken || c.req.header("authorization") !== `Bearer ${adminToken}`) return c.json({ error: "unauthorised" }, 401);
    const tenant = c.req.param("tenant");
    if (!books[tenant]) return c.json({ error: "unknown tenant" }, 404);
    const { label = "app" } = await c.req.json().catch(() => ({}));
    const key = "ge_" + crypto.randomBytes(24).toString("hex");
    db.prepare("INSERT INTO api_keys (hash, tenant_id, label) VALUES (?,?,?)").run(hash(key), tenant, label);
    return c.json({ key, tenant, label, note: "Store this key now; it is not shown again." }, 201);
  });

  // Public capture form: a landing page or QR page posts here. No key needed; tenant is in the URL.
  const Form = z.object({ email: z.string().email(), name: z.string().max(120).optional(), phone: z.string().max(40).optional(), message: z.string().max(2000).optional(), consent: z.union([z.boolean(), z.literal("on"), z.literal("yes")]).optional(), source: z.string().max(80).optional() });
  app.post("/f/:tenant", async (c) => {
    const tenant = c.req.param("tenant");
    const raw = c.req.header("content-type")?.includes("json") ? await c.req.json() : Object.fromEntries(await c.req.formData());
    const f = Form.parse(raw);
    const r = await engine.handleEvent(tenant, { type: "form.submitted", source: f.source || "form", contact: { email: f.email, name: f.name, phone: f.phone, consent: !!f.consent }, data: { message: f.message || "" } });
    return c.json({ ok: true, state: r.contact.state });
  });

  // Public chat endpoint for the website widget (tenant in URL). The agent replies within its limits.
  const Chat = z.object({ email: z.string().email(), name: z.string().max(120).optional(), phone: z.string().max(40).optional(), text: z.string().min(1).max(2000), agent: z.string().optional(), human_token: z.string().optional(), website: z.string().max(0).optional() /* honeypot: bots fill it */ });
  app.post("/c/:tenant", async (c) => {
    const m = Chat.parse(await c.req.json());
    const r = await agent.handleMessage(c.req.param("tenant"), { contact: { email: m.email, name: m.name, phone: m.phone }, text: m.text, agent: m.agent, ip: ipOf(c), human_token: m.human_token });
    return c.json({ reply: r.reply || "Thanks, a team member will get back to you shortly.", decision: r.decision, options: r.options, payment_url: r.payment_url });
  });

  // Demo receptionist pages (one per business built from its website).
  const demoHtml = require("fs").readFileSync(path.join(__dirname, "..", "public", "demo.html"), "utf8");
  app.get("/demo/:tenant", (c) => (books[c.req.param("tenant")]?.agents ? c.html(demoHtml) : c.text("No demo for this business", 404)));
  app.get("/demo-info/:tenant", (c) => { const b = books[c.req.param("tenant")]; return b ? c.json({ name: b.name, niche: b.niche }) : c.json({ error: "not found" }, 404); });

  // Public online booking (website / booking page): see free times, book.
  app.get("/b/:tenant/availability", (c) => c.json(bookings.availability(c.req.param("tenant"), c.req.query())));
  const OnlineBook = z.object({ email: z.string().email(), name: z.string().max(120).optional(), phone: z.string().max(40).optional(), service: z.string(), start: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/), staff: z.string().optional() });
  app.post("/b/:tenant/book", async (c) => { const b = OnlineBook.parse(await c.req.json()); return c.json(await bookings.create(c.req.param("tenant"), { contact: { email: b.email, name: b.name, phone: b.phone }, service: b.service, start: b.start, staff: b.staff, source: "online" }), 201); });
  // Calendar feed for staff phones: /ical/<tenant>/<ical_token>.ics
  app.get("/ical/:tenant/:token", (c) => { const b = books[c.req.param("tenant")]; if (!b?.booking?.ical_token || c.req.param("token") !== b.booking.ical_token + ".ics") return c.text("not found", 404); return c.body(bookings.ical(b.tenant), 200, { "content-type": "text/calendar" }); });

  // Booking links from emails: confirm (verify), manage (view + cancel).
  const page = (title, body) => c_html(`<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><title>${title}</title><body style="font-family:system-ui;max-width:420px;margin:40px auto;padding:0 16px;color:#1d2733"><h2>${title}</h2>${body}</body>`);
  function c_html(h) { return h; }
  app.get("/v/:token", async (c) => { const b = await bookings.verify(c.req.param("token")); return c.html(page("Booking confirmed", `<p>${b.service}${b.staff ? ` with ${b.staff}` : ""}<br>${b.start.replace("T", " at ")}</p><p>A confirmation with a calendar invite is on its way.</p>`)); });
  app.get("/m/:token", (c) => {
    const b = bookings.byToken(c.req.param("token")); if (!b) return c.text("Link not valid", 404);
    return c.html(page("Your booking", `<p>${books[b.tenant_id].booking.services[b.service]?.name || b.service}<br>${b.start.replace("T", " at ")}<br>Status: ${b.status}</p>${["booked", "pending"].includes(b.status) ? `<form method=post action="/m/${b.manage_token}/cancel"><button style="padding:10px 16px">Cancel booking</button></form>` : ""}`));
  });
  app.post("/m/:token/cancel", async (c) => {
    const b = bookings.byToken(c.req.param("token")); if (!b) return c.text("Link not valid", 404);
    const r = await bookings.cancel(b.tenant_id, b.id, { by: "customer" });
    return c.html(page("Booking cancelled", `<p>Your booking has been cancelled.${r.late_cancel ? " As this was within the notice period, a late cancellation fee may apply." : ""}</p>`));
  });

  // Payments: mock checkout (no Stripe key) and Stripe webhook.
  app.get("/pay/mock/:id", (c) => { const p = db.prepare("SELECT * FROM payments WHERE id = ?").get(c.req.param("id")); if (!p) return c.text("not found", 404);
    return c.html(page("Test payment", `<p>${p.description}: $${(p.amount_cents / 100).toFixed(2)}</p><p>This is a test checkout. No money moves.</p>${p.status === "paid" ? "<p><b>Paid</b></p>" : `<form method=post><button style="padding:10px 16px">Pay (test)</button></form>`}`)); });
  app.post("/pay/mock/:id", async (c) => { if (tenantMode(books[db.prepare("SELECT tenant_id FROM payments WHERE id = ?").get(c.req.param("id"))?.tenant_id]) === "live") return c.text("mock payments are disabled in live mode", 403); await payments.markPaid(c.req.param("id")); return c.html(page("Payment received", "<p>Thanks! (test payment)</p>")); });
  app.get("/pay/done/:id", (c) => c.html(page("Thanks!", "<p>Your payment is being confirmed.</p>")));
  app.get("/pay/cancel/:id", (c) => c.html(page("Payment cancelled", "<p>No payment was taken.</p>")));
  app.post("/webhooks/stripe", async (c) => {
    const raw = await c.req.text();
    if (!payments.verifyStripe(raw, c.req.header("stripe-signature"))) return c.text("bad signature", 400);
    const ev = JSON.parse(raw);
    if (ev.type === "checkout.session.completed" && ev.data.object.payment_status === "paid") await payments.markPaid(ev.data.object.metadata?.payment_id || ev.data.object.client_reference_id);
    return c.json({ received: true });
  });

  // Unsubscribe link target.
  app.get("/u/:tenant/:contact", (c) => {
    db.prepare("UPDATE contacts SET unsubscribed = 1 WHERE tenant_id = ? AND id = ?").run(c.req.param("tenant"), c.req.param("contact"));
    return c.text("You have been unsubscribed.");
  });

  // Everything under /v1 needs an API key, which fixes the tenant.
  app.use("/v1/*", async (c, next) => {
    const key = (c.req.header("authorization") || "").replace(/^Bearer\s+/i, "");
    const row = key && db.prepare("SELECT tenant_id FROM api_keys WHERE hash = ?").get(hash(key));
    if (!row) return c.json({ error: "invalid API key" }, 401);
    c.set("tenant", row.tenant_id);
    await next();
  });

  const Event = z.object({ type: z.string().min(1).max(80), contact: z.object({ email: z.string().email().optional(), phone: z.string().optional(), name: z.string().optional(), consent: z.boolean().optional() }).default({}), data: z.record(z.any()).default({}), source: z.string().optional() });
  app.post("/v1/events", async (c) => c.json(await engine.handleEvent(c.get("tenant"), Event.parse(await c.req.json())), 202));

  app.get("/v1/contacts", (c) => {
    const { state, email } = c.req.query();
    let sql = "SELECT * FROM contacts WHERE tenant_id = ?"; const args = [c.get("tenant")];
    if (state) { sql += " AND state = ?"; args.push(state); }
    if (email) { sql += " AND email = ?"; args.push(email.toLowerCase()); }
    return c.json(db.prepare(sql + " ORDER BY created_at DESC LIMIT 500").all(...args).map(publicContact));
  });
  app.get("/v1/contacts/:id", (c) => {
    const row = db.prepare("SELECT * FROM contacts WHERE tenant_id = ? AND id = ?").get(c.get("tenant"), c.req.param("id"));
    return row ? c.json({ ...publicContact(row), events: db.prepare("SELECT type, data, at FROM events WHERE contact_id = ? ORDER BY id").all(row.id), messages: db.prepare("SELECT channel, subject, status, at FROM messages WHERE contact_id = ? ORDER BY id").all(row.id), jobs: db.prepare("SELECT template, status, run_at FROM jobs WHERE contact_id = ? ORDER BY id").all(row.id) }) : c.json({ error: "not found" }, 404);
  });
  app.delete("/v1/contacts/:id", (c) => {  // privacy: delete on request
    const t = c.get("tenant"), id = c.req.param("id");
    for (const tbl of ["events", "jobs", "messages"]) db.prepare(`DELETE FROM ${tbl} WHERE tenant_id = ? AND contact_id = ?`).run(t, id);
    const r = db.prepare("DELETE FROM contacts WHERE tenant_id = ? AND id = ?").run(t, id);
    return c.json({ deleted: r.changes });
  });

  const Hook = z.object({ url: z.string().url(), events: z.array(z.string()).default(["*"]) });
  app.post("/v1/webhooks", async (c) => {
    const h = Hook.parse(await c.req.json());
    const secret = "whsec_" + crypto.randomBytes(20).toString("hex");
    const r = db.prepare("INSERT INTO webhooks (tenant_id, url, secret, events) VALUES (?,?,?,?)").run(c.get("tenant"), h.url, secret, JSON.stringify(h.events));
    return c.json({ id: Number(r.lastInsertRowid), url: h.url, events: h.events, secret }, 201);
  });
  app.get("/v1/stats", (c) => {
    const t = c.get("tenant");
    return c.json({
      contacts_by_state: db.prepare("SELECT state, COUNT(*) n FROM contacts WHERE tenant_id = ? GROUP BY state").all(t),
      contacts_by_source: db.prepare("SELECT source, COUNT(*) n FROM contacts WHERE tenant_id = ? GROUP BY source").all(t),
      messages: db.prepare("SELECT status, COUNT(*) n FROM messages WHERE tenant_id = ? GROUP BY status").all(t),
      jobs: db.prepare("SELECT status, COUNT(*) n FROM jobs WHERE tenant_id = ? GROUP BY status").all(t),
    });
  });

  const Msg = z.object({ contact: z.object({ email: z.string().email(), name: z.string().optional() }), text: z.string().min(1).max(4000), channel: z.string().default("chat"), agent: z.string().optional() });
  app.post("/v1/messages", async (c) => c.json(await agent.handleMessage(c.get("tenant"), Msg.parse(await c.req.json()))));
  // Bookings (staff screen, phone bookings, walk-ins, other apps, external systems)
  const Bk = z.object({ contact: z.object({ email: z.string().email().optional(), name: z.string().optional(), phone: z.string().optional() }).default({}), service: z.string(), start: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/), staff: z.string().optional(), source: z.enum(["online", "agent", "phone", "walk_in", "manual", "external"]).default("manual"), notes: z.string().max(500).optional() });
  app.get("/v1/availability", (c) => c.json(bookings.availability(c.get("tenant"), c.req.query())));
  app.post("/v1/bookings", async (c) => c.json(await bookings.create(c.get("tenant"), Bk.parse(await c.req.json())), 201));
  app.patch("/v1/bookings/:id", async (c) => c.json(await bookings.update(c.get("tenant"), c.req.param("id"), await c.req.json())));
  app.post("/v1/bookings/:id/cancel", async (c) => c.json(await bookings.cancel(c.get("tenant"), c.req.param("id"), { by: (await c.req.json().catch(() => ({}))).by || "staff" })));
  app.post("/v1/payments", async (c) => { const b = z.object({ contact: z.object({ email: z.string().email() }), amount: z.number().positive().max(10000), description: z.string().max(200), booking_id: z.string().optional() }).parse(await c.req.json());
    const { row } = engine.upsertContact(c.get("tenant"), b.contact, "payment"); return c.json(await payments.link(c.get("tenant"), { contact_id: row.id, booking_id: b.booking_id, amount: b.amount, description: b.description }), 201); });
  app.get("/v1/menu", (c) => c.json(books[c.get("tenant")].catalog || null));
  app.post("/v1/walkins", async (c) => c.json(await bookings.walkIn(c.get("tenant"), await c.req.json()), 201));
  app.get("/v1/day", (c) => c.json(bookings.daySheet(c.get("tenant"), c.req.query("date") || require("./bookings").nowLocal(books[c.get("tenant")].booking?.timezone).date)));
  app.get("/v1/agent/summary", (c) => c.json(agent.summary(c.get("tenant"))));
  app.post("/v1/agent/simulate", async (c) => {
    const { personas } = await c.req.json().catch(() => ({}));
    return c.json(await simulate(db, agent, books, c.get("tenant"), personas));
  });

  return { app, engine, agent, bookings, payments, db, books };
}

if (require.main === module) {
  const { app, engine, bookings } = createApp();
  engine.startTimers();
  setInterval(() => bookings.releaseUnverified(2), 5 * 60e3);
  const port = Number(process.env.PORT || 8787);
  serve({ fetch: app.fetch, port }, () => console.log(`Growth engine on http://localhost:${port}`));
}
module.exports = { createApp };
