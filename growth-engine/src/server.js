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
const { createTasks } = require("./tasks");
const { createSecurity } = require("./security");
const { registerOps, deleteContact } = require("./ops");
const { checkEmail } = require("./emailcheck");
const guard = require("./guard");
const webhooks = require("./webhooks");

// Constant-time compare for secrets.
function safeEq(a, b) { if (!b) return false; const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); }
function createApp({ trustChatEmail = false, db = open(), tenantsDir = path.join(__dirname, "..", "tenants"), adminToken = process.env.ADMIN_TOKEN } = {}) {
  const books = loadAll(tenantsDir);
  for (const b of Object.values(books)) db.prepare("INSERT OR IGNORE INTO tenants (id, name) VALUES (?, ?)").run(b.tenant, b.name);
  const engine = createEngine(db, books);
  const bookings = createBookings(db, books, engine);
  const payments = createPayments(db, books, engine);
  const agent = createAgent(db, engine, books, bookings, payments);
  const tasks = createTasks(db);
  const security = createSecurity(db);
  guard.useStore(security.rateLimit);
  webhooks.setQueue(tasks);
  agent.setTasks(tasks);
  const ops = registerOps({ db, books, engine, bookings, tasks, security });
  const ipOf = (c) => c.req.header("cf-connecting-ip") || c.req.header("x-forwarded-for")?.split(",")[0].trim() || "local";
  const app = new Hono();

  // Security headers on every response.
  app.use("*", async (c, next) => {
    await next();
    const h = c.res.headers;
    h.set("X-Content-Type-Options", "nosniff"); h.set("X-Frame-Options", "DENY"); h.set("Referrer-Policy", "no-referrer");
    h.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()"); h.set("Cross-Origin-Opener-Policy", "same-origin");
    if ((c.req.header("x-forwarded-proto") || new URL(c.req.url).protocol.replace(":", "")) === "https") h.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    // The chat page may be embedded (widget) on the business's own site: allowed sites come from the rulebook (widget.domains), any site in test mode.
    const embed = /^\/demo\//.test(new URL(c.req.url).pathname) && new URL(c.req.url).searchParams.get("embed") === "1";
    const tb = embed ? books[new URL(c.req.url).pathname.split("/")[2]] : null;
    const ancestors = embed ? ((tb?.widget?.domains || []).map((d) => "https://" + d).join(" ") || (globalMode() === "live" ? "'none'" : "*")) : "'none'";
    if (embed) h.delete("X-Frame-Options");
    if ((h.get("content-type") || "").includes("text/html")) h.set("Content-Security-Policy", `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors ${ancestors}; base-uri 'none'; form-action 'self'; object-src 'none'`);
    h.delete("X-Powered-By");
  });
  // Request size cap (stripe webhooks and chat messages are far smaller).
  app.use("*", require("hono/body-limit").bodyLimit({ maxSize: 256 * 1024, onError: (c) => c.json({ error: "request too large" }, 413) }));
  // Public pages that take tokens or create things: per-IP limits against guessing and spam.
  const pubLimit = (key, n, ms) => async (c, next) => guard.rateLimit(`${key}:${ipOf(c)}`, n, ms) ? next() : c.json({ error: "too many requests, please wait" }, 429);
  app.use("/v/*", pubLimit("tok", 30, 15 * 60e3)); app.use("/m/*", pubLimit("tok", 30, 15 * 60e3)); app.use("/pay/*", pubLimit("pay", 60, 15 * 60e3));
  app.use("/b/*", pubLimit("bk", 60, 60e3)); app.use("/c/*/history", pubLimit("hist", 30, 60e3));
  app.onError((err, c) => err.name === "ZodError" ? c.json({ error: "invalid input", issues: err.issues }, 400) : (err.status && err.status < 500) ? c.json({ error: err.message, ...(err.alternatives ? { alternatives: err.alternatives } : {}) }, err.status) : (console.error("error:", err), c.json({ error: "something went wrong" }, 500)));
  app.get("/health", (c) => {
    const failed = db.prepare("SELECT COUNT(*) n FROM tasks WHERE status = 'failed' AND updated_at > datetime('now','-1 day')").get().n;
    const stuck = db.prepare("SELECT COUNT(*) n FROM tasks WHERE assignee = 'engine' AND status IN ('queued','retry') AND run_at < ?").get(Date.now() - 15 * 60e3).n;
    const ai = db.prepare("SELECT COUNT(*) n, SUM(ok) ok FROM ai_calls WHERE at > datetime('now','-1 hour')").get();
    return c.json({ ok: failed === 0 && stuck === 0, mode: globalMode(), tenants: publicTenants().length, tasks: { failed_24h: failed, overdue: stuck }, ai_last_hour: { calls: ai.n, ok: ai.ok || 0 }, model: require("./ai").modelStatus() });
  });

  // Staff sign-in (staff screen, phone app). Sessions last 12 hours.
  app.post("/staff/login", async (c) => {
    const { tenant, email, password } = await c.req.json().catch(() => ({}));
    if (!guard.rateLimit(`login:${ipOf(c)}`, 10, 15 * 60e3)) return c.json({ error: "too many attempts, try again in 15 minutes" }, 429);
    // Per-account lock too, so a spread-out (many IPs) password guess still stops: 20 failures in an hour.
    if (db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action = 'staff.login_failed' AND actor = ? AND at > datetime('now','-1 hour')").get(String(email || "?")).n >= 20) return c.json({ error: "this account is temporarily locked, try again later" }, 429);
    const s = books[tenant] && security.login(tenant, email, password);
    security.audit(tenant || "?", email || "?", s ? "staff.login" : "staff.login_failed", "", "", ipOf(c));
    return s ? c.json(s) : c.json({ error: "email or password is incorrect" }, 401);
  });
  app.post("/staff/logout", (c) => { security.logout((c.req.header("authorization") || "").replace(/^Bearer\s+/i, "")); return c.json({ ok: true }); });
  // Admin: first manager account for a business.
  app.post("/admin/tenants/:tenant/staff", async (c) => {
    if (!safeEq(c.req.header("authorization") || "", adminToken ? `Bearer ${adminToken}` : null)) return c.json({ error: "unauthorised" }, 401);
    if (!books[c.req.param("tenant")]) return c.json({ error: "unknown tenant" }, 404);
    return c.json(security.addStaff(c.req.param("tenant"), await c.req.json()), 201);
  });
  // Email provider bounce/complaint webhook (Resend, Postmark, SES...): stop emailing that address and tell staff.
  app.post("/webhooks/email-events", async (c) => {
    if (!process.env.EMAIL_WEBHOOK_TOKEN || c.req.query("token") !== process.env.EMAIL_WEBHOOK_TOKEN) return c.json({ error: "unauthorised" }, 401);
    const ev = await c.req.json().catch(() => ({}));
    const email = String(ev.email || ev.data?.to?.[0] || ev.Recipient || "").toLowerCase(), kind = String(ev.type || ev.RecordType || "bounce").toLowerCase();
    if (!email) return c.json({ error: "no email" }, 400);
    for (const k of db.prepare("SELECT * FROM contacts WHERE email = ?").all(email)) {
      const d = JSON.parse(k.data || "{}");
      if (/complain|spam/.test(kind)) { db.prepare("UPDATE contacts SET unsubscribed = 1 WHERE id = ?").run(k.id); d.email_complaint = new Date().toISOString(); }
      else d.email_bounced = new Date().toISOString();
      db.prepare("UPDATE contacts SET data = ? WHERE id = ?").run(JSON.stringify(d), k.id);
      for (const b of db.prepare("SELECT id, start, service FROM bookings WHERE contact_id = ? AND status IN ('pending','booked') AND start >= date('now')").all(k.id))
        tasks.add(k.tenant_id, { type: "contact.call", assignee: "staff", title: `Email to ${k.name || email} bounced. Call ${k.phone || "them"} to confirm ${b.service} ${b.start.replace("T", " ")}`, payload: { booking_id: b.id, contact_id: k.id, phone: k.phone }, idem_key: `bounce:${b.id}` });
    }
    return c.json({ ok: true });
  });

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
  const Chat = z.object({ token: z.string().max(120).optional(), context: z.string().max(1000).optional(), email: z.string().email(), name: z.string().max(120).optional(), phone: z.string().max(40).optional(), text: z.string().min(1).max(2000), agent: z.string().optional(), human_token: z.string().optional(), website: z.string().max(0).optional() /* honeypot: bots fill it */ });
  // ---- Returning-visitor sign-in. Anonymous visitors chat as visitor-*@demo.invalid. To chat as their real self
  // (see their bookings, be remembered on a new device) they prove the email with a 6-digit code. Without that proof
  // the chat never acts as a real customer's email, so nobody can type someone else's email to reach their record.
  db.exec("CREATE TABLE IF NOT EXISTS chat_signin (tenant_id TEXT, email TEXT, code_hash TEXT, visitor TEXT, expires INTEGER, tries INTEGER DEFAULT 0, PRIMARY KEY (tenant_id, email))");
  const SIGN_KEY = process.env.SESSION_SECRET || process.env.ADMIN_TOKEN || crypto.randomBytes(32).toString("hex");
  const signTok = (tn, email, exp) => `${exp}.${crypto.createHmac("sha256", SIGN_KEY).update(`${tn}|${email}|${exp}`).digest("hex").slice(0, 40)}`;
  const tokOk = (tn, email, tok) => { const [exp] = String(tok || "").split("."); return +exp > Date.now() && safeEq(tok, signTok(tn, email, exp)); };
  const isVisitor = (e) => /^visitor-[a-z0-9]+@demo\.invalid$/i.test(e || "");
  app.post("/c/:tenant/signin/start", async (c) => {
    const tn = c.req.param("tenant"), b = books[tn]; if (!b) return c.json({ error: "not found" }, 404);
    const m = z.object({ email: z.string().email(), visitor: z.string().max(80).optional() }).parse(await c.req.json()), email = m.email.toLowerCase();
    if (!guard.rateLimit(`si:${ipOf(c)}`, 6, 3600e3) || !guard.rateLimit(`sie:${tn}:${email}`, 3, 3600e3)) return c.json({ error: "too many codes requested, try again later" }, 429);
    const chk = await checkEmail(email); if (!chk.ok) return c.json({ error: chk.message, suggestion: chk.suggestion }, 422);
    const code = String(crypto.randomInt(0, 1e6)).padStart(6, "0");
    db.prepare("INSERT INTO chat_signin (tenant_id, email, code_hash, visitor, expires, tries) VALUES (?,?,?,?,?,0) ON CONFLICT(tenant_id, email) DO UPDATE SET code_hash = excluded.code_hash, visitor = excluded.visitor, expires = excluded.expires, tries = 0").run(tn, email, crypto.createHash("sha256").update(code).digest("hex"), m.visitor || null, Date.now() + 10 * 60e3);
    const known = db.prepare("SELECT id FROM contacts WHERE tenant_id = ? AND email = ?").get(tn, email);
    const subject = `Your ${b.name} chat code: ${code}`, text = `Your code is ${code}. It expires in 10 minutes.\n\nIf you didn't ask for this, you can ignore this email.`;
    const mode = tenantMode(b), r = mode === "live" ? await require("./channels").sendEmail({ to: email, subject, text }) : { channel: "email", status: `${mode} (not sent)` };
    db.prepare("INSERT INTO messages (tenant_id, contact_id, channel, to_addr, subject, body, status, direction) VALUES (?,?,?,?,?,?,?, 'out')").run(tn, known?.id || null, r.channel, email, subject, text, r.status);
    return c.json({ ok: true, sent_to: email }); // same answer whether or not we know the email (no account probing)
  });
  app.post("/c/:tenant/signin/finish", async (c) => {
    const tn = c.req.param("tenant"); if (!books[tn]) return c.json({ error: "not found" }, 404);
    const m = z.object({ email: z.string().email(), code: z.string().regex(/^\d{6}$/), visitor: z.string().max(80).optional() }).parse(await c.req.json()), email = m.email.toLowerCase();
    const row = db.prepare("SELECT * FROM chat_signin WHERE tenant_id = ? AND email = ?").get(tn, email);
    if (!row || row.expires < Date.now() || row.tries >= 5) return c.json({ error: "that code has expired, please ask for a new one" }, 400);
    if (!safeEq(crypto.createHash("sha256").update(m.code).digest("hex"), row.code_hash)) { db.prepare("UPDATE chat_signin SET tries = tries + 1 WHERE tenant_id = ? AND email = ?").run(tn, email); return c.json({ error: "that code isn't right" }, 400); }
    db.prepare("DELETE FROM chat_signin WHERE tenant_id = ? AND email = ?").run(tn, email);
    // Bring this visit's chat (and anything learned in it) over to their real record.
    const { row: k } = engine.upsertContact(tn, { email }, "chat");
    const v = isVisitor(m.visitor) ? db.prepare("SELECT id, data FROM contacts WHERE tenant_id = ? AND email = ?").get(tn, m.visitor.toLowerCase()) : null;
    if (v && v.id !== k.id) {
      db.prepare("UPDATE messages SET contact_id = ? WHERE contact_id = ?").run(k.id, v.id);
      db.prepare("UPDATE bookings SET contact_id = ? WHERE contact_id = ?").run(k.id, v.id);
      const vd = JSON.parse(v.data || "{}"), kd = JSON.parse(k.data || "{}");
      for (const f of ["details", "site_trail", "profile", "pending_booking"]) if (vd[f] && !kd[f]) kd[f] = vd[f];
      kd.email_verified = true; db.prepare("UPDATE contacts SET data = ? WHERE id = ?").run(JSON.stringify(kd), k.id);
    } else { const kd = JSON.parse(k.data || "{}"); kd.email_verified = true; db.prepare("UPDATE contacts SET data = ? WHERE id = ?").run(JSON.stringify(kd), k.id); }
    const exp = Date.now() + 90 * 86400e3;
    return c.json({ ok: true, email, token: signTok(tn, email, exp), name: k.name || null });
  });
  app.post("/c/:tenant/signin/check", async (c) => { const m = await c.req.json().catch(() => ({})); return c.json({ ok: tokOk(c.req.param("tenant"), String(m.email || "").toLowerCase(), m.token) }); });

  app.post("/c/:tenant", async (c) => {
    const m = Chat.parse(await c.req.json());
    const chk = await checkEmail(m.email);
    if (!chk.ok) return c.json({ reply: chk.message, decision: "check_email", suggestion: chk.suggestion });
    if (!trustChatEmail && !isVisitor(m.email) && !tokOk(c.req.param("tenant"), m.email.toLowerCase(), m.token)) return c.json({ error: "please sign in again", decision: "signin" }, 401);
    const r = await agent.handleMessage(c.req.param("tenant"), { contact: { email: m.email, name: m.name, phone: m.phone }, text: m.text, agent: m.agent, ip: ipOf(c), human_token: m.human_token, site_context: m.context });
    return c.json({ reply: r.reply || "Thanks, a team member will get back to you shortly.", decision: r.decision, action: r.action, options: r.options, payment_url: r.payment_url, forms: r.forms });
  });

  // Demo chat history so a visitor's conversation survives a reload (anonymous demo visitors only, never real customers).
  app.get("/c/:tenant/history", (c) => {
    const v = String(c.req.query("visitor") || "").toLowerCase();
    if (!isVisitor(v) && !tokOk(c.req.param("tenant"), v, c.req.header("x-chat-token"))) return c.json([]);
    const k = db.prepare("SELECT id FROM contacts WHERE tenant_id = ? AND email = ?").get(c.req.param("tenant"), v);
    return c.json(k ? db.prepare("SELECT direction, body FROM messages WHERE contact_id = ? AND channel = 'chat' ORDER BY id").all(k.id) : []);
  });
  // Demo receptionist pages (one per business built from its website).
  const demoHtml = require("fs").readFileSync(path.join(__dirname, "..", "public", "demo.html"), "utf8");
  // Test console: list of sample businesses, chat links, staff screen.
  const staffHtml = require("fs").readFileSync(path.join(__dirname, "..", "public", "staff.html"), "utf8");
  const publicTenants = () => Object.values(books).filter((b) => !b.private_demo && b.tenant !== "us").map((b) => ({ id: b.tenant, name: b.name, niche: b.niche, chat: !!b.agents && Object.keys(b.agents).length > 0, calendar: !!b.booking, ordering: !!b.ordering }));
  app.get("/demo-index", (c) => c.json(publicTenants()));
  app.get("/staff", (c) => c.html(staffHtml));
  app.get("/", (c) => c.html(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Growth engine (test)</title>
<body style="font:16px/1.5 system-ui;max-width:520px;margin:0 auto;padding:18px;color:#1d2733;background:#f4f6f9"><h2 style="margin:4px 0">Growth engine - test site</h2>
<p style="color:#5e6468;font-size:14px">Sample businesses only. Test mode: no real emails, texts or payments. Emails appear in the staff screen's Outbox.</p>
${publicTenants().map((b) => `<div style="background:#fff;border:1px solid #e3e7ee;border-radius:12px;padding:12px 14px;margin:10px 0"><b>${b.name}</b><br><span style="color:#5e6468;font-size:13px">${b.niche}${b.calendar ? " &middot; calendar" : ""}${b.ordering ? " &middot; orders" : ""}</span><br>${b.chat ? `<a href="/demo/${b.id}">Chat as a customer</a> &middot; ` : ""}<a href="/staff#${b.id}">Staff screen</a></div>`).join("")}
<p style="color:#5e6468;font-size:13px">Staff login: manager@demo.test with the test password.</p></body>`));
  // Is the business open right now (from its booking hours)? null when unknown.
  function openNow(b) {
    const hrs = b.booking?.hours; if (!hrs) return null;
    const nl = require("./bookings").nowLocal(b.booking.timezone), day = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][new Date(nl.date + "T12:00:00").getDay()];
    const h = hrs[day]; if (!h || /closed/i.test(h)) return false;
    const m = /(\d{1,2})(?::(\d\d))?\s*(am|pm)?\s*-\s*(\d{1,2})(?::(\d\d))?\s*(am|pm)?/i.exec(h); if (!m) return null;
    const to = (H, M, ap, end) => ((+H % 12) + (/pm/i.test(ap || "") || (!ap && (end || +H < 7)) ? 12 : 0)) * 60 + (+M || 0);
    return nl.minutes >= to(m[1], m[2], m[3]) && nl.minutes < to(m[4], m[5], m[6], true);
  }
  // A pretend business web page with the widget on it, to see how it behaves on a real site.
  app.get("/site/:tenant", (c) => { const b = books[c.req.param("tenant")]; if (!b?.agents || b.private_demo) return c.text("not found", 404);
    const svc = Object.values(b.booking?.services || {}).slice(0, 4).map((s) => `<li>${H(s.name)}${s.price ? ` - $${s.price}` : ""}</li>`).join("");
    return c.html(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>${H(b.name)}</title><style>body{font:17px/1.6 system-ui;margin:0;color:#222}header{background:#24313f;color:#fff;padding:28px 20px}main{max-width:720px;margin:auto;padding:20px}.tag{background:#fff3c4;padding:8px 12px;font-size:13px}</style>
<div class=tag>Sample website to show the chat widget. Test mode.</div><header><b>${H(b.name)}</b></header><main><h1>${H(c.req.query("page") || "Our services")}</h1><p>${H(b.about?.what || "Welcome.")}</p><ul>${svc}</ul>${"<p>" + H(b.about?.why || "") + "</p>"}${"<p style='color:#999'>More about us below.</p>".repeat(1)}<div style="height:500px"></div><h2>Knee and running injuries</h2><p>Clicking, aching or swelling knees, shin splints and runner's knee.</p><div style="height:500px"></div><h2>Pricing and health funds</h2><p>See our fees and how health fund claims work.</p><div style="height:500px"></div><h2>Meet the team</h2><p>${H(b.about?.team || "")}</p><div style="height:600px"></div></main>
<script src="/widget.js" data-business="${H(b.tenant)}" async></script>`); });
  app.get("/widget.js", (c) => c.body(require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "public", "widget.js"), "utf8"), 200, { "content-type": "application/javascript; charset=utf-8", "cache-control": "public, max-age=300", "access-control-allow-origin": "*" }));
  app.get("/demo/:tenant", (c) => (books[c.req.param("tenant")]?.agents ? c.html(demoHtml) : c.text("No demo for this business", 404)));
  app.get("/demo-info/:tenant", (c) => { const b = books[c.req.param("tenant")]; return b ? c.json({ colour: b.widget?.colour || null, brand: { name: process.env.BRAND_NAME || "Arcane Labs", url: process.env.BRAND_URL || null }, open_now: openNow(b), name: b.name, niche: b.niche, from_website: !!b.private_demo, tagline: b.about?.tagline || null }) : c.json({ error: "not found" }, 404); });

  // Public online booking (website / booking page): see free times, book.
  // Plain booking form (no AI). Always open, including for customers whose chat is suspended.
  app.get("/book/:tenant", (c) => { const b = books[c.req.param("tenant")]; if (!b?.booking) return c.text("not found", 404); return c.html(require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "public", "book.html"), "utf8")); });
  app.get("/b/:tenant/services", (c) => { const b = books[c.req.param("tenant")]; if (!b?.booking) return c.json({ error: "not found" }, 404);
    return c.json({ name: b.name, today: require("./bookings").nowLocal(b.booking.timezone).date, services: Object.entries(b.booking.services).map(([id, s]) => ({ id, name: s.name, minutes: s.minutes, price: s.price })) }); });
  const wasRude = (tn, emails, ip) => emails.filter(Boolean).some((e) => { const d = JSON.parse(db.prepare("SELECT data FROM contacts WHERE tenant_id = ? AND email = ?").get(tn, String(e).toLowerCase())?.data || "{}"); return (d.abuse || []).length || (d.suspensions || []).length; }) || agent.ipSuspended(tn, ip);
  // Enquiry form (no AI): goes straight to staff To-do and the chat history.
  // ---- Feedback -> learning. Customers rate the chat (1-5, optional comment). Low ratings become a staff to-do; staff
  // turn them into a short "lesson" in their own words, and approved lessons go into the AI's instructions for that
  // business. Raw customer comments never reach the AI directly (they could carry instructions). Lessons live in the
  // database, not in any model, so they carry over unchanged when the model changes.
  db.exec("CREATE TABLE IF NOT EXISTS feedback (id INTEGER PRIMARY KEY, tenant_id TEXT, contact_id INTEGER, rating INTEGER, comment TEXT, booked INTEGER, site_trail TEXT, at TEXT DEFAULT (datetime('now')))");
  db.exec("CREATE TABLE IF NOT EXISTS lessons (id INTEGER PRIMARY KEY, tenant_id TEXT, text TEXT, from_feedback INTEGER, active INTEGER DEFAULT 1, at TEXT DEFAULT (datetime('now')))");
  app.post("/c/:tenant/feedback", async (c) => {
    const tn = c.req.param("tenant"); if (!books[tn]) return c.json({ error: "not found" }, 404);
    if (!guard.rateLimit(`fb:${tn}:${ipOf(c)}`, 5, 3600e3)) return c.json({ error: "thanks, we already have your feedback" }, 429);
    const m = z.object({ email: z.string().email(), token: z.string().max(120).optional(), rating: z.number().int().min(1).max(5), comment: z.string().max(600).optional() }).parse(await c.req.json());
    const email = m.email.toLowerCase(); if (!isVisitor(email) && !tokOk(tn, email, m.token)) return c.json({ error: "please sign in again" }, 401);
    const k = db.prepare("SELECT id, name, data FROM contacts WHERE tenant_id = ? AND email = ?").get(tn, email); if (!k) return c.json({ error: "chat first, then rate it" }, 400);
    const d = JSON.parse(k.data || "{}"), booked = db.prepare("SELECT COUNT(*) n FROM bookings WHERE tenant_id = ? AND (contact_id = ? OR id IN (SELECT value FROM json_each(?)))").get(tn, k.id, JSON.stringify(d.my_bookings || [])).n > 0;
    const comment = (m.comment || "").replace(/[<>]/g, "").trim();
    const id = db.prepare("INSERT INTO feedback (tenant_id, contact_id, rating, comment, booked, site_trail) VALUES (?,?,?,?,?,?)").run(tn, k.id, m.rating, comment, booked ? 1 : 0, d.site_trail || null).lastInsertRowid;
    if (m.rating <= 3 || comment) tasks.add(tn, { type: "feedback.review", assignee: "staff", priority: m.rating <= 2 ? 2 : 4,
      title: `Chat rated ${m.rating}/5${comment ? `: "${comment.slice(0, 120)}"` : ""}`,
      payload: { feedback_id: Number(id), contact_id: k.id, rating: m.rating, comment, hint: "Read the chat. If the AI should do something differently, choose add_lesson and write the lesson in your own words.", options: ["add_lesson", "no_change"] },
      idem_key: `fb:${id}` });
    return c.json({ ok: true, reply: m.rating >= 4 ? "Thanks so much, that's great to hear!" : "Thanks for telling us. The team will look at this chat and use it to do better." });
  });
  app.post("/b/:tenant/enquiry", async (c) => { const tn = c.req.param("tenant"); if (!books[tn]) return c.json({ error: "not found" }, 404);
    if (!guard.rateLimit(`enq:${tn}:${ipOf(c)}`, 5, 3600e3)) return c.json({ error: "too many messages, please try later" }, 429);
    const m = z.object({ email: z.string().email(), name: z.string().max(120).optional(), phone: z.string().max(40).optional(), message: z.string().min(2).max(2000), visitor: z.string().max(80).optional() }).parse(await c.req.json());
    const { row: k } = engine.upsertContact(tn, { email: m.email, name: m.name, phone: m.phone }, "chat");
    db.prepare("INSERT INTO messages (tenant_id, contact_id, channel, to_addr, subject, body, status, direction) VALUES (?,?,?,?,?,?,?,?)").run(tn, k.id, "chat", null, "enquiry", m.message, "received", "in");
    const flagged = wasRude(tn, [m.email, m.visitor], ipOf(c));
    tasks.add(tn, { type: "enquiry.reply", assignee: "staff", priority: 4, title: `${flagged ? "[Flag: rude in chat recently] " : ""}Enquiry from ${m.name || m.email}${m.phone ? " (" + m.phone + ")" : ""}: "${m.message.slice(0, 120)}"`, payload: { contact_id: k.id, email: m.email, phone: m.phone, message: m.message } });
    return c.json({ ok: true, reply: "Thanks, your message is with the team. They'll get back to you." }); });
  app.get("/b/:tenant/availability", (c) => c.json(bookings.availability(c.req.param("tenant"), c.req.query())));
  const OnlineBook = z.object({ email: z.string().email(), name: z.string().max(120).optional(), phone: z.string().max(40).optional(), service: z.string(), start: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/), staff: z.string().optional(), visitor: z.string().max(80).optional() });
  app.post("/b/:tenant/book", async (c) => { const b = OnlineBook.parse(await c.req.json());
    const chk = await checkEmail(b.email); if (!chk.ok) return c.json({ error: chk.message, reason: chk.reason, suggestion: chk.suggestion }, 422); const flagged = wasRude(c.req.param("tenant"), [b.email, b.visitor], ipOf(c));
    return c.json(await bookings.create(c.req.param("tenant"), { ...(flagged ? { notes: "Flag: was rude in chat recently, see chat history" } : {}), contact: { email: b.email, name: b.name, phone: b.phone }, service: b.service, start: b.start, staff: b.staff, source: "online" }), 201); });
  // Calendar feed for staff phones: /ical/<tenant>/<ical_token>.ics
  app.get("/ical/:tenant/:token", (c) => { const b = books[c.req.param("tenant")]; if (!b?.booking?.ical_token || c.req.param("token") !== b.booking.ical_token + ".ics") return c.text("not found", 404); return c.body(bookings.ical(b.tenant), 200, { "content-type": "text/calendar" }); });

  // Booking links from emails: confirm (verify), manage (view + cancel).
  const H = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  const page = (title, body) => c_html(`<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><title>${title}</title><body style="font-family:system-ui;max-width:420px;margin:40px auto;padding:0 16px;color:#1d2733"><h2>${title}</h2>${body}</body>`);
  function c_html(h) { return h; }
  app.get("/v/:token", async (c) => {
    let b; try { b = await bookings.verify(c.req.param("token")); } catch (e) { return c.html(page("Link not valid", `<p>${H(e.message)}</p><p>If you need help, reply to your booking email or contact the business directly.</p>`), 404); }
    const what = `<p>${b.service}${b.staff ? ` with ${b.staff}` : ""}<br>${b.start.replace("T", " at ")}</p>`, again = `<p><a href="/demo/${b.tenant_id}">Book another time</a></p>`;
    const pages = {
      confirmed: ["Booking confirmed", `${what}<p>A confirmation with a calendar invite is on its way.</p>`],
      already_confirmed: ["Already confirmed", `${what}<p>You're all set, nothing more to do.</p>`],
      reconfirmed: ["Booking confirmed", `${what}<p>That time had been released, but it was still free, so it's yours. A confirmation is on its way.</p>`],
      expired_taken: ["Sorry, that time has gone", `${what}<p>It wasn't confirmed in time and someone else has since booked it.</p>${b.alternatives?.length ? `<p>Still free that day: ${b.alternatives.map((s) => s.slice(11)).join(", ")}</p>` : ""}${again}`],
      cancelled: ["This booking was cancelled", `${what}${again}`],
      past: ["This time has passed", `${what}${again}`],
      completed: ["Thanks for visiting", `${what}${again}`],
    };
    const [title, body] = pages[b.outcome] || pages.confirmed;
    return c.html(page(title, body));
  });
  app.get("/m/:token", (c) => {
    const b = bookings.byToken(c.req.param("token")); if (!b) return c.text("Link not valid", 404);
    return c.html(page("Your booking", `<p>${H(books[b.tenant_id].booking.services[b.service]?.name || b.service)}<br>${H(b.start.replace("T", " at "))}<br>Status: ${H(b.status)}</p>${["booked", "pending"].includes(b.status) ? `<form method=post action="/m/${b.manage_token}/cancel"><button style="padding:10px 16px">Cancel booking</button></form>` : ""}`));
  });
  app.post("/m/:token/cancel", async (c) => {
    const b = bookings.byToken(c.req.param("token")); if (!b) return c.text("Link not valid", 404);
    const r = await bookings.cancel(b.tenant_id, b.id, { by: "customer" });
    return c.html(page("Booking cancelled", `<p>Your booking has been cancelled.${r.late_cancel ? " As this was within the notice period, a late cancellation fee may apply." : ""}</p>`));
  });

  // Payments: mock checkout (no Stripe key) and Stripe webhook.
  app.get("/pay/mock/:id", (c) => { const p = db.prepare("SELECT * FROM payments WHERE id = ?").get(c.req.param("id")); if (!p) return c.text("not found", 404);
    return c.html(page("Test payment", `<p>${H(p.description)}: $${(p.amount_cents / 100).toFixed(2)}</p><p>This is a test checkout. No money moves.</p>${p.status === "paid" ? "<p><b>Paid</b></p>" : `<form method=post><button style="padding:10px 16px">Pay (test)</button></form>`}`)); });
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
    let actor, role;
    if (key.startsWith("sess_")) { const s = security.session(key); if (!s) return c.json({ error: "session expired, please sign in again" }, 401); c.set("tenant", s.tenant_id); actor = `staff:${s.email}`; role = s.role; }
    else { const row = key && db.prepare("SELECT tenant_id, label FROM api_keys WHERE hash = ?").get(hash(key)); if (!row) return c.json({ error: "invalid API key" }, 401); c.set("tenant", row.tenant_id); actor = `app:${row.label}`; role = "manager"; }
    c.set("actor", actor); c.set("role", role);
    const method = c.req.method, p = c.req.path;
    const need = method === "GET" ? (/^\/v1\/(audit|export)/.test(p) ? "manager" : "readonly") : /^\/v1\/(webhooks|staff|system|export)/.test(p) ? "manager" : "staff";
    if (!security.can(role, need)) return c.json({ error: `needs ${need} access` }, 403);
    const idem = method === "POST" && c.req.header("idempotency-key");
    if (idem) { const prev = security.idemGet(c.get("tenant"), idem); if (prev) return c.json(prev.body, prev.status, { "idempotent-replay": "true" }); }
    await next();
    if (method !== "GET") {
      security.audit(c.get("tenant"), actor, `${method} ${p}`, "", c.res.status, ipOf(c));
      if (idem && c.res.status < 500) { try { security.idemPut(c.get("tenant"), idem, c.res.status, await c.res.clone().json()); } catch {} }
    }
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
    return c.json({ deleted: deleteContact(db, c.get("tenant"), c.req.param("id")) });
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
  app.get("/v1/menu", (c) => { const b = books[c.get("tenant")]; return c.json(b.catalog || (b.booking ? { categories: [{ name: "Services", items: Object.entries(b.booking.services).map(([id, s]) => ({ id, ...s })) }] } : null)); });
  app.post("/v1/walkins", async (c) => c.json(await bookings.walkIn(c.get("tenant"), await c.req.json()), 201));
  // Orders (restaurants): list and move through received -> preparing -> ready -> collected/delivered.
  // What the AI earned the business (last 30 days) versus what the service costs them.
  app.get("/v1/learning", (c) => {
    const tn = c.get("tenant"), fb = db.prepare("SELECT rating, comment, booked, site_trail, at FROM feedback WHERE tenant_id = ? AND at > datetime('now','-30 days')").all(tn);
    const avg = (a) => a.length ? Math.round((a.reduce((s, x) => s + x.rating, 0) / a.length) * 10) / 10 : null;
    // Which sections people read before booking vs not: tells the business what on its site is working.
    const trails = db.prepare("SELECT c.id, json_extract(c.data,'$.site_trail') t, (SELECT COUNT(*) FROM bookings b WHERE b.contact_id = c.id OR b.id IN (SELECT value FROM json_each(COALESCE(json_extract(c.data,'$.my_bookings'),'[]')))) n FROM contacts c WHERE c.tenant_id = ? AND json_extract(c.data,'$.site_trail') IS NOT NULL").all(tn);
    const sec = {}; for (const r of trails) for (const s of (/Sections they read: ([^.]*)\./.exec(r.t || "")?.[1] || "").split("; ").filter(Boolean)) { sec[s] ||= { section: s, visitors: 0, booked: 0 }; sec[s].visitors++; if (r.n) sec[s].booked++; }
    return c.json({ ratings: { count: fb.length, average: avg(fb), booked_avg: avg(fb.filter((x) => x.booked)), not_booked_avg: avg(fb.filter((x) => !x.booked)) },
      recent_comments: fb.filter((x) => x.comment).slice(-10).map((x) => ({ rating: x.rating, comment: x.comment, at: x.at })),
      sections: Object.values(sec).map((s) => ({ ...s, booking_rate: Math.round((s.booked / s.visitors) * 100) })).sort((a, b) => b.visitors - a.visitors).slice(0, 10),
      lessons: db.prepare("SELECT id, text, at FROM lessons WHERE tenant_id = ? AND active = 1 ORDER BY id DESC").all(tn) });
  });
  app.post("/v1/lessons/:id/remove", (c) => { db.prepare("UPDATE lessons SET active = 0 WHERE id = ? AND tenant_id = ?").run(Number(c.req.param("id")), c.get("tenant")); return c.json({ ok: true }); });

  app.get("/v1/value", (c) => {
    const tn = c.get("tenant"), b = books[tn], since = new Date(Date.now() - 30 * 86400e3).toISOString().slice(0, 19).replace("T", " ");
    const svc = b.booking?.services || {};
    const bk = db.prepare("SELECT service, start, created_at FROM bookings WHERE tenant_id = ? AND source = 'agent' AND status IN ('booked','pending','completed','arrived') AND created_at >= ?").all(tn, since);
    const bookingValue = bk.reduce((s, x) => s + (Number(svc[x.service]?.price) || 0), 0);
    const ords = db.prepare("SELECT COALESCE(SUM(total_cents),0) v, COUNT(*) n FROM orders WHERE tenant_id = ? AND status != 'cancelled' AND created_at >= ?").get(tn, since);
    const pays = db.prepare("SELECT COALESCE(SUM(amount_cents),0) v, COUNT(*) n FROM payments WHERE tenant_id = ? AND status = 'paid' AND booking_id IS NULL AND created_at >= ?").get(tn, since);
    const hrs = b.booking?.hours || {};
    const afterHours = bk.filter((x) => { const d = new Date(x.created_at.replace(" ", "T") + "Z"); const local = new Date(d.toLocaleString("en-US", { timeZone: b.booking?.timezone || "Australia/Sydney" }));
      const h = hrs[["sun", "mon", "tue", "wed", "thu", "fri", "sat"][local.getDay()]]; const m = /(\d{1,2})(?::(\d\d))?\s*(am|pm)?\s*-\s*(\d{1,2})(?::(\d\d))?\s*(am|pm)?/i.exec(h || "");
      if (!m) return true; const to = (H, M, ap) => ((+H % 12) + (/pm/i.test(ap || "") || (!ap && +H < 8) ? 12 : 0)) * 60 + (+M || 0);
      const now = local.getHours() * 60 + local.getMinutes(); return now < to(m[1], m[2], m[3]) || now > to(m[4], m[5], m[6] || "pm"); }).length;
    const enquiries = db.prepare("SELECT COUNT(*) n FROM tasks WHERE tenant_id = ? AND type = 'enquiry.reply' AND created_at >= ?").get(tn, since)?.n || 0;
    const chats = db.prepare("SELECT COUNT(DISTINCT contact_id) n FROM agent_log WHERE tenant_id = ? AND at >= ?").get(tn, since)?.n || 0;
    const total = bookingValue + ords.v / 100 + pays.v / 100, price = Number(b.plan?.price) || 199;
    return c.json({ days: 30, chats, bookings: bk.length, booking_value: bookingValue, after_hours_bookings: afterHours, orders: ords.n, order_value: ords.v / 100, vouchers: pays.n, voucher_value: pays.v / 100, enquiries, total_value: Math.round(total), plan_price: price, return_x: price ? Math.round((total / price) * 10) / 10 : null });
  });
  app.get("/v1/orders", (c) => c.json(db.prepare("SELECT o.*, k.name, k.phone, k.email FROM orders o LEFT JOIN contacts k ON k.id = o.contact_id WHERE o.tenant_id = ? ORDER BY o.created_at DESC LIMIT 100").all(c.get("tenant")).map((o) => ({ ...o, items: JSON.parse(o.items || "[]") }))));
  app.patch("/v1/orders/:id", async (c) => {
    const { status } = z.object({ status: z.enum(["received", "preparing", "ready", "collected", "delivered", "cancelled"]) }).parse(await c.req.json());
    const o = db.prepare("SELECT * FROM orders WHERE id = ? AND tenant_id = ?").get(c.req.param("id"), c.get("tenant")); if (!o) return c.json({ error: "not found" }, 404);
    db.prepare("UPDATE orders SET status = ? WHERE id = ?").run(status, o.id);
    const k = db.prepare("SELECT email, name FROM contacts WHERE id = ?").get(o.contact_id);
    if (status === "ready" && k?.email) db.prepare("INSERT INTO messages (tenant_id, contact_id, channel, to_addr, subject, body, status, direction) VALUES (?,?,?,?,?,?,?, 'out')").run(o.tenant_id, o.contact_id, "email", k.email, `Your order is ready`, `Hi ${k.name || "there"}, your ${o.mode === "delivery" ? "order is on its way" : "order is ready to collect"}. Order ${o.id}.`, `${tenantMode(books[o.tenant_id])} (not sent)`);
    await engine.handleEvent(o.tenant_id, { type: `order.${status}`, contact: { email: k?.email }, data: { order_id: o.id } }).catch(() => {});
    return c.json({ ok: true, status });
  });
  // Outbox: every email/text/chat the engine prepared (in test mode nothing leaves; this is where you see it).
  app.get("/v1/outbox", (c) => c.json(db.prepare("SELECT m.id, m.channel, m.to_addr, m.subject, m.body, m.status, m.direction, m.at, k.name FROM messages m LEFT JOIN contacts k ON k.id = m.contact_id WHERE m.tenant_id = ? ORDER BY m.id DESC LIMIT ?").all(c.get("tenant"), Math.min(300, Number(c.req.query("limit")) || 80))));
  app.get("/v1/payments", (c) => c.json(db.prepare("SELECT p.*, k.name FROM payments p LEFT JOIN contacts k ON k.id = p.contact_id WHERE p.tenant_id = ? ORDER BY p.rowid DESC LIMIT 100").all(c.get("tenant"))));
  app.get("/v1/day", (c) => !books[c.get("tenant")].booking ? c.json({ date: c.req.query("date") || "", bookings: [], waiting: [], no_calendar: true }) : c.json(bookings.daySheet(c.get("tenant"), c.req.query("date") || require("./bookings").nowLocal(books[c.get("tenant")].booking?.timezone).date)));
  app.get("/v1/agent/summary", (c) => c.json(agent.summary(c.get("tenant"))));
  app.post("/v1/agent/simulate", async (c) => {
    const { personas } = await c.req.json().catch(() => ({}));
    return c.json(await simulate(db, agent, books, c.get("tenant"), personas));
  });

  // Tasks: anything to be done, by the engine, a connected app (AI staff), or a person.
  const TaskIn = z.object({ type: z.string().min(1).max(80), payload: z.record(z.any()).default({}), assignee: z.string().regex(/^(engine|staff|app:[\w.-]+)$/).default("engine"), run_at: z.string().optional(), delay: z.string().optional(), priority: z.number().int().min(1).max(9).default(5), max_attempts: z.number().int().min(1).max(20).default(5), repeat_every: z.string().optional(), idem_key: z.string().max(200).optional(), title: z.string().max(200).optional() });
  const own = (c) => { const t = tasks.get(c.req.param("id")); if (!t || t.tenant_id !== c.get("tenant")) throw Object.assign(new Error("task not found"), { status: 404 }); return t; };
  app.get("/v1/tasks", (c) => c.json(tasks.list(c.get("tenant"), c.req.query())));
  app.post("/v1/tasks", async (c) => c.json(tasks.add(c.get("tenant"), { ...TaskIn.parse(await c.req.json()), created_by: c.get("actor") }), 201));
  app.get("/v1/tasks/:id", (c) => c.json({ ...own(c), history: tasks.history(c.req.param("id")) }));
  app.patch("/v1/tasks/:id", async (c) => { own(c); return c.json(tasks.update(c.req.param("id"), await c.req.json())); });
  app.post("/v1/tasks/claim", async (c) => { const { assignee, types, limit = 5 } = await c.req.json(); if (!/^(app:[\w.-]+|staff)$/.test(assignee || "")) return c.json({ error: "assignee must be app:<name> or staff" }, 400); return c.json(tasks.claim(assignee, { tenantId: c.get("tenant"), types, limit: Math.min(50, limit), by: c.get("actor") })); });
  app.post("/v1/tasks/:id/complete", async (c) => {
    const t = own(c), result = await c.req.json().catch(() => ({}));
    // Staff decisions that change data.
    if (t.type === "feedback.review" && result.choice === "add_lesson") {
      const lesson = String(result.lesson || result.note || "").replace(/[<>{}\[\]`]/g, "").trim().slice(0, 240);
      if (lesson.length < 5) return c.json({ error: "write the lesson in a sentence, e.g. 'Mention the student rate when someone says they're a student'" }, 400);
      db.prepare("INSERT INTO lessons (tenant_id, text, from_feedback) VALUES (?,?,?)").run(c.get("tenant"), lesson, t.payload.feedback_id);
    }
    if (t.type === "contact.review" && result.choice === "lift_suspension") { const k = db.prepare("SELECT data FROM contacts WHERE id = ? AND tenant_id = ?").get(t.payload.contact_id, c.get("tenant")); if (k) { const d = JSON.parse(k.data || "{}"); delete d.abuse_paused_until; d.abuse = []; db.prepare("DELETE FROM abuse_ips WHERE tenant_id = ?").run(c.get("tenant")); db.prepare("UPDATE contacts SET data = ? WHERE id = ?").run(JSON.stringify(d), t.payload.contact_id); } }
    if (t.type === "attendance.check" && ["completed", "no_show"].includes(result.choice)) await bookings.update(c.get("tenant"), t.payload.booking_id, { status: result.choice });
    return c.json(tasks.complete(t.id, result, { by: c.get("actor") }));
  });
  app.post("/v1/tasks/:id/fail", async (c) => { const t = own(c); const { error = "failed", retry = true } = await c.req.json().catch(() => ({})); return c.json(tasks.fail(t.id, error, { retry })); });
  app.post("/v1/tasks/:id/cancel", (c) => { const t = own(c); return c.json(tasks.update(t.id, { status: "cancelled" })); });
  app.get("/v1/inbox", (c) => c.json(tasks.list(c.get("tenant"), { assignee: "staff", status: "queued" })));

  app.post("/v1/staff", async (c) => c.json(security.addStaff(c.get("tenant"), await c.req.json()), 201));
  app.get("/v1/staff", (c) => c.json(db.prepare("SELECT id, email, name, role, active, created_at FROM staff WHERE tenant_id = ?").all(c.get("tenant"))));
  app.patch("/v1/staff/:id", async (c) => { const { role, active } = await c.req.json(); if (role) db.prepare("UPDATE staff SET role = ? WHERE id = ? AND tenant_id = ?").run(role, c.req.param("id"), c.get("tenant")); if (active != null) { db.prepare("UPDATE staff SET active = ? WHERE id = ? AND tenant_id = ?").run(active ? 1 : 0, c.req.param("id"), c.get("tenant")); if (!active) db.prepare("DELETE FROM sessions WHERE staff_id = ?").run(c.req.param("id")); } return c.json({ ok: true }); });
  app.get("/v1/audit", (c) => c.json(security.auditList(c.get("tenant"))));

  // Data export (the business owns its data) and a customer's own data (privacy access request).
  app.get("/v1/export", (c) => {
    const t = c.get("tenant"), all = (tbl) => db.prepare(`SELECT * FROM ${tbl} WHERE tenant_id = ?`).all(t);
    return c.json({ exported_at: new Date().toISOString(), tenant: t, contacts: all("contacts"), bookings: all("bookings"), orders: all("orders"), payments: all("payments"), events: all("events"), messages: all("messages"), tasks: all("tasks") });
  });
  app.get("/v1/contacts/:id/export", (c) => {
    const t = c.get("tenant"), id = c.req.param("id"), row = db.prepare("SELECT * FROM contacts WHERE tenant_id = ? AND id = ?").get(t, id);
    if (!row) return c.json({ error: "not found" }, 404);
    const of = (tbl) => db.prepare(`SELECT * FROM ${tbl} WHERE tenant_id = ? AND contact_id = ?`).all(t, id);
    return c.json({ contact: row, bookings: of("bookings"), orders: of("orders"), payments: of("payments"), messages: of("messages"), chats: of("agent_log") });
  });
  app.post("/v1/system/backup", async (c) => c.json(await tasks.handlers["system.backup"]({ tenant_id: c.get("tenant"), payload: {} })));
  app.post("/v1/bookings/:id/resend-verification", async (c) => c.json(await bookings.resendVerification(c.get("tenant"), c.req.param("id"))));
  app.post("/v1/email/check", async (c) => c.json(await checkEmail((await c.req.json()).email)));

  // Test deployments: a manager login for each sample business (only when DEMO_STAFF_PASSWORD is set).
  if (process.env.DEMO_STAFF_PASSWORD && globalMode() !== "live") for (const b of publicTenants()) {
    if (process.env.DEMO_STAFF_PASSWORD.length < 10) { console.warn("DEMO_STAFF_PASSWORD must be at least 10 characters - staff login not created"); break; }
    const ex = db.prepare("SELECT id FROM staff WHERE tenant_id = ? AND email = 'manager@demo.test'").get(b.id);
    if (ex) db.prepare("UPDATE staff SET pass_hash = ? WHERE id = ?").run(require("./security").hashPassword(process.env.DEMO_STAFF_PASSWORD), ex.id); // password changed in settings
    else security.addStaff(b.id, { email: "manager@demo.test", name: "Demo manager", role: "manager", password: process.env.DEMO_STAFF_PASSWORD });
  }
  return { app, engine, agent, bookings, payments, db, books, tasks, security, ops };
}

if (require.main === module) {
  const { app, engine, tasks, ops } = createApp();
  engine.startTimers();
  ops.ensureSchedules();
  tasks.start(Number(process.env.TASK_TICK_MS || 5000));
  const port = Number(process.env.PORT || 8787);
  serve({ fetch: app.fetch, port }, () => console.log(`Growth engine on http://localhost:${port}`));
}
module.exports = { createApp };
