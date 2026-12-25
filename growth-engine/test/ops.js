// Backend scenarios: task queue, staff roles, audit, idempotency, email verification in every situation,
// bounces, reminders, attendance, webhooks retry, privacy export/delete, backups.
process.env.ENGINE_LOCAL_NOW = "2027-01-05T10:00";
process.env.AI_FORCE = "mock";
process.env.EMAIL_WEBHOOK_TOKEN = "hooktoken";
process.env.BACKUP_DIR = require("path").join(require("os").tmpdir(), "ge-backup-test-" + process.pid);
const assert = require("assert");
const fs = require("fs");
const { open } = require("../src/db");
const { createApp } = require("../src/server");

let n = 0; const ok = (m) => { n++; console.log("  PASS " + m); };
(async () => {
  const db = open(":memory:");
  const { app, tasks, bookings, ops } = createApp({ db, adminToken: "admin", trustChatEmail: true });
  const req = async (method, url, body, token, headers = {}) => { const r = await app.request(url, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, body: j, headers: r.headers }; };
  const key = (await req("POST", "/admin/tenants/demo-spa/keys", { label: "staffapp" }, "admin")).body.key;

  // --- Tasks: add, run, repeat, retry -> fail -> staff alert, idempotent keys, external app claims
  tasks.register("test.ok", async (t) => ({ echo: t.payload.x }));
  let flaky = 0; tasks.register("test.flaky", async () => { flaky++; throw new Error("boom"); });
  const t1 = tasks.add("demo-spa", { type: "test.ok", payload: { x: 1 }, repeat_every: "1h" });
  const t1b = tasks.add("demo-spa", { type: "test.ok", idem_key: "same" }), t1c = tasks.add("demo-spa", { type: "test.ok", idem_key: "same" });
  await tasks.runDue();
  assert.equal(tasks.get(t1.id).status, "done"); assert.equal(tasks.get(t1.id).result.echo, 1);
  assert.ok(db.prepare("SELECT 1 FROM tasks WHERE type = 'test.ok' AND status = 'queued' AND created_by = 'repeat'").get());
  assert.equal(t1b.id, t1c.id);
  const t2 = tasks.add("demo-spa", { type: "test.flaky", max_attempts: 2 });
  await tasks.runDue(); assert.equal(tasks.get(t2.id).status, "retry");
  db.prepare("UPDATE tasks SET run_at = 0 WHERE id = ?").run(t2.id); await tasks.runDue();
  assert.equal(tasks.get(t2.id).status, "failed"); assert.equal(flaky, 2);
  assert.ok(tasks.list("demo-spa", { assignee: "staff", type: "alert.task_failed" }).length);
  const ext = (await req("POST", "/v1/tasks", { type: "blog.draft", assignee: "app:writer", payload: { topic: "winter skin" }, title: "Blog: winter skin" }, key)).body;
  const claimed = (await req("POST", "/v1/tasks/claim", { assignee: "app:writer" }, key)).body;
  assert.equal(claimed[0].id, ext.id);
  assert.equal((await req("POST", "/v1/tasks/claim", { assignee: "app:writer" }, key)).body.length, 0); // locked, not given twice
  await req("POST", `/v1/tasks/${ext.id}/complete`, { text: "draft..." }, key);
  assert.equal((await req("GET", `/v1/tasks/${ext.id}`, null, key)).body.status, "done");
  ok("tasks: run, repeat, retry then fail with a staff alert, idempotent keys, other apps claim and complete (no double claim)");

  // --- Staff accounts, roles, audit, idempotency
  await req("POST", "/admin/tenants/demo-spa/staff", { email: "boss@spa.test", name: "Boss", role: "manager", password: "correct horse battery" }, "admin");
  await req("POST", "/v1/staff", { email: "mia@spa.test", name: "Mia", role: "staff", password: "mia password 123" }, key);
  assert.equal((await req("POST", "/staff/login", { tenant: "demo-spa", email: "mia@spa.test", password: "wrong" })).status, 401);
  const mia = (await req("POST", "/staff/login", { tenant: "demo-spa", email: "mia@spa.test", password: "mia password 123" })).body.token;
  assert.equal((await req("GET", "/v1/inbox", null, mia)).status, 200);
  assert.equal((await req("POST", "/v1/webhooks", { url: "https://x.test/h" }, mia)).status, 403);
  assert.equal((await req("GET", "/v1/export", null, mia)).status, 403);
  const boss = (await req("POST", "/staff/login", { tenant: "demo-spa", email: "boss@spa.test", password: "correct horse battery" })).body.token;
  assert.equal((await req("GET", "/v1/export", null, boss)).status, 200);
  const idemBody = { contact: { email: "idem@x.test", name: "Idem" }, service: "relax_60", start: "2027-01-06T13:00", source: "phone" };
  const a1 = await req("POST", "/v1/bookings", idemBody, mia, { "idempotency-key": "abc" }), a2 = await req("POST", "/v1/bookings", idemBody, mia, { "idempotency-key": "abc" });
  assert.equal(a1.body.id, a2.body.id); assert.equal(a2.headers.get("idempotent-replay"), "true");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM bookings WHERE start = '2027-01-06T13:00'").get().n, 1);
  assert.ok((await req("GET", "/v1/audit", null, boss)).body.some((a) => a.actor === "staff:mia@spa.test" && /bookings/.test(a.action)));
  await req("POST", "/staff/logout", null, mia); assert.equal((await req("GET", "/v1/inbox", null, mia)).status, 401);
  ok("staff: password login, roles (staff can't change webhooks or export), audit log, idempotency keys stop double bookings, logout");

  // --- Email verification: every situation
  const book = async (email, start) => (await req("POST", "/b/demo-spa/book", { email, name: "V", service: "relax_60", start })).body;
  const page = async (tok) => { const r = await app.request(`/v/${tok}`); return { status: r.status, html: await r.text() }; };
  const tok = (id) => db.prepare("SELECT manage_token FROM bookings WHERE id = ?").get(id).manage_token;
  const p1 = await book("ver1@x.test", "2027-01-07T10:00"); assert.equal(p1.status, "pending");
  assert.match((await page(tok(p1.id))).html, /Booking confirmed/);
  assert.match((await page(tok(p1.id))).html, /Already confirmed/);                         // double click
  const p1b = await book("ver1@x.test", "2027-01-08T10:00"); assert.equal(p1b.status, "booked"); // proven email: no second verify
  assert.equal((await page("nope")).status, 404);                                          // bad link
  const p2 = await book("ver2@x.test", "2027-01-07T12:00");
  db.prepare("UPDATE bookings SET created_at = datetime('now','-50 minutes') WHERE id = ?").run(p2.id);
  let r = await bookings.releaseUnverified(2); assert.equal(r.nudged, 1);                  // reminder to confirm
  r = await bookings.releaseUnverified(2); assert.equal(r.nudged, 0);                      // only once
  db.prepare("UPDATE bookings SET created_at = datetime('now','-3 hours') WHERE id = ?").run(p2.id);
  r = await bookings.releaseUnverified(2); assert.equal(r.released, 1);
  assert.ok(db.prepare("SELECT 1 FROM messages WHERE subject LIKE 'We''ve released%'").get());
  assert.match((await page(tok(p2.id))).html, /still free, so it's yours/);                // late click, time still free
  const p3 = await book("ver3@x.test", "2027-01-07T14:00");
  db.prepare("UPDATE bookings SET created_at = datetime('now','-3 hours') WHERE id = ?").run(p3.id); await bookings.releaseUnverified(2);
  await req("POST", "/v1/bookings", { contact: { email: "walk@x.test" }, service: "relax_60", start: "2027-01-07T14:00", staff: db.prepare("SELECT staff FROM bookings WHERE id = ?").get(p3.id).staff, source: "phone" }, key);
  assert.match((await page(tok(p3.id))).html, /someone else has since booked it/);         // late click, time taken
  const p4 = await book("ver4@x.test", "2027-01-08T15:00"); await bookings.cancel("demo-spa", p4.id, { by: "staff" });
  assert.match((await page(tok(p4.id))).html, /was cancelled/);
  const p5 = await book("ver5@x.test", "2027-01-05T15:00"); db.prepare("UPDATE bookings SET start = '2027-01-05T09:00', end = '2027-01-05T10:00' WHERE id = ?").run(p5.id);
  assert.match((await page(tok(p5.id))).html, /time has passed/);
  const p6 = await book("ver6@x.test", "2027-01-08T11:00");
  for (let i = 0; i < 3; i++) await req("POST", `/v1/bookings/${p6.id}/resend-verification`, {}, key);
  assert.equal((await req("POST", `/v1/bookings/${p6.id}/resend-verification`, {}, key)).body.sent, false); // limited
  ok("verification: confirm, double click, proven email skips verify, bad link, one nudge, release + email, late click (free -> confirmed, taken -> alternatives), cancelled, past, resend limited");

  // --- Email address problems
  const typo = await req("POST", "/b/demo-spa/book", { email: "sam@gmial.com", service: "relax_60", start: "2027-01-08T09:00" });
  assert.equal(typo.status, 422); assert.equal(typo.body.suggestion, "sam@gmail.com");
  assert.equal((await req("POST", "/b/demo-spa/book", { email: "x@mailinator.com", service: "relax_60", start: "2027-01-08T09:00" })).body.reason, "disposable");
  const chatTypo = await req("POST", "/c/demo-spa", { email: "jo@hotmial.com", text: "hi" });
  assert.equal(chatTypo.body.decision, "check_email"); assert.match(chatTypo.body.reply, /hotmail\.com/);
  const bb = await book("bounce@x.test", "2027-01-08T13:00");
  assert.equal((await req("POST", "/webhooks/email-events?token=bad", { email: "bounce@x.test" })).status, 401);
  await req("POST", "/webhooks/email-events?token=hooktoken", { type: "bounce", email: "bounce@x.test" });
  assert.ok(tasks.list("demo-spa", { assignee: "staff", type: "contact.call" }).some((t) => t.payload.booking_id === bb.id));
  await bookings.email("demo-spa", bb.id, "verify");
  assert.ok(db.prepare("SELECT 1 FROM messages WHERE status = 'skipped (bounced)'").get());
  ok("email problems: typo suggestions (booking + chat), disposable refused, bounce stops emails and asks staff to call");

  // --- Reminders, attendance, no-shows
  const rem = (await req("POST", "/v1/bookings", { contact: { email: "rem@x.test", name: "Rem" }, service: "relax_60", start: "2027-01-06T10:00", source: "phone" }, key)).body;
  await tasks.handlers["scan.reminders"]({ tenant_id: "demo-spa" }); await tasks.handlers["scan.reminders"]({ tenant_id: "demo-spa" });
  assert.equal(db.prepare("SELECT COUNT(*) n FROM tasks WHERE type = 'booking.reminder' AND idem_key = ?").get(`reminder:${rem.id}`).n, 1);
  await tasks.runDue();
  assert.ok(db.prepare("SELECT 1 FROM messages WHERE subject LIKE 'Reminder: Relax%' OR subject LIKE 'Reminder: %'").get());
  const past = (await req("POST", "/v1/bookings", { contact: { email: "ns@x.test", name: "Nora" }, service: "relax_60", start: "2027-01-06T15:00", source: "phone" }, key)).body;
  db.prepare("UPDATE bookings SET start = '2027-01-05T08:00', end = '2027-01-05T09:00' WHERE id = ?").run(past.id);
  await tasks.handlers["scan.ended"]({ tenant_id: "demo-spa" });
  const att = tasks.list("demo-spa", { type: "attendance.check" })[0]; assert.match(att.title, /Nora/);
  await req("POST", `/v1/tasks/${att.id}/complete`, { choice: "no_show" }, key);
  assert.equal(db.prepare("SELECT status FROM bookings WHERE id = ?").get(past.id).status, "no_show");
  ok("reminders queued once per booking and sent; after the appointment staff get an attended/no-show task that updates the booking");

  // --- Webhook failures are kept and retried
  await req("POST", "/v1/webhooks", { url: "http://127.0.0.1:9/hook" }, key);
  await req("POST", "/v1/events", { type: "custom.thing", contact: { email: "wh@x.test" } }, key);
  assert.ok(tasks.list("demo-spa", { type: "webhook.deliver" }).length >= 1);
  ok("webhooks: failed delivery becomes a retrying task instead of being lost");

  // --- Privacy and backups
  const cid = db.prepare("SELECT id FROM contacts WHERE email = 'rem@x.test'").get().id;
  const exp = (await req("GET", `/v1/contacts/${cid}/export`, null, key)).body; assert.ok(exp.bookings.length >= 1);
  await req("DELETE", `/v1/contacts/${cid}`, null, key);
  assert.ok(!db.prepare("SELECT 1 FROM contacts WHERE id = ?").get(cid));
  assert.equal(db.prepare("SELECT contact_id FROM bookings WHERE id = ?").get(rem.id).contact_id, null);
  const bk = await tasks.handlers["system.backup"]({ payload: {} }); assert.ok(fs.existsSync(bk.file));
  ops.ensureSchedules(); ops.ensureSchedules();
  assert.equal(db.prepare("SELECT COUNT(*) n FROM tasks WHERE tenant_id = '_system' AND type = 'system.backup' AND status = 'queued'").get().n, 1);
  const h = (await req("GET", "/health")).body; assert.ok("tasks" in h);
  ok("privacy: export one customer, delete keeps bookings anonymised; backups written; schedules created once; health shows tasks");

  fs.rmSync(process.env.BACKUP_DIR, { recursive: true, force: true });
  console.log(`${n} checks passed.`);
})().catch((e) => { console.error("FAIL", e); process.exit(1); });
