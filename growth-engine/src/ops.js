// Built-in task handlers and schedules: reminders, attendance follow-up, webhooks, AI jobs, custom events,
// calls to other apps, backups, privacy clean-up and housekeeping.
const { DateTime } = require("luxon");
const { complete } = require("./ai");
const { sign } = require("./webhooks");
const { backup } = require("./tasks");

const localNow = (tz) => process.env.ENGINE_LOCAL_NOW ? DateTime.fromISO(process.env.ENGINE_LOCAL_NOW, { zone: tz }) : DateTime.now().setZone(tz);
const iso = (dt) => dt.toFormat("yyyy-MM-dd'T'HH:mm");

function registerOps({ db, books, engine, bookings, tasks, security }) {
  const T = tasks.register;

  // Customers: reminder before each booking (email now; SMS once a provider is connected).
  T("booking.reminder", async (t) => {
    const b = db.prepare("SELECT * FROM bookings WHERE id = ?").get(t.payload.booking_id);
    if (!b || b.status !== "booked") return { skipped: `booking is ${b?.status || "gone"}` };
    await bookings.email(b.tenant_id, b.id, "reminder");
    await engine.handleEvent(b.tenant_id, { type: "booking.reminder", contact: { email: db.prepare("SELECT email FROM contacts WHERE id = ?").get(b.contact_id)?.email }, data: { booking_id: b.id, start: b.start } }).catch(() => {});
    return { reminded: b.id };
  });
  T("scan.reminders", async (t) => {
    const book = books[t.tenant_id]; if (!book?.booking) return { skipped: "no calendar" };
    const hours = book.booking.reminder_hours ?? 24; if (!hours) return { skipped: "reminders off" };
    const now = localNow(book.booking.timezone), from = iso(now.plus({ hours: hours - 1 })), to = iso(now.plus({ hours: hours + 1 }));
    const due = db.prepare("SELECT id FROM bookings WHERE tenant_id = ? AND status = 'booked' AND start >= ? AND start < ?").all(t.tenant_id, from, to);
    for (const b of due) tasks.add(t.tenant_id, { type: "booking.reminder", payload: { booking_id: b.id }, idem_key: `reminder:${b.id}`, created_by: "scan.reminders" });
    return { queued: due.length };
  });
  // After an appointment: ask staff to mark attended or no-show, and fire booking.ended for the rulebook (reviews, rebooking).
  T("scan.ended", async (t) => {
    const book = books[t.tenant_id]; if (!book?.booking) return { skipped: "no calendar" };
    const cutoff = iso(localNow(book.booking.timezone).minus({ minutes: 30 }));
    const ended = db.prepare("SELECT b.id, b.service, b.start, b.contact_id, c.name, c.email FROM bookings b LEFT JOIN contacts c ON c.id = b.contact_id WHERE b.tenant_id = ? AND b.status = 'booked' AND b.end < ? AND b.end >= ?").all(t.tenant_id, cutoff, iso(localNow(book.booking.timezone).minus({ days: 2 })));
    for (const b of ended) {
      tasks.add(t.tenant_id, { type: "attendance.check", assignee: "staff", title: `Did ${b.name || "the customer"} attend ${b.service} at ${b.start.slice(11)}?`, payload: { booking_id: b.id, options: ["completed", "no_show"] }, idem_key: `attend:${b.id}`, created_by: "scan.ended" });
      await engine.handleEvent(t.tenant_id, { type: "booking.ended", contact: { email: b.email }, data: { booking_id: b.id, service: b.service } }).catch(() => {});
    }
    return { checked: ended.length };
  });
  T("bookings.release_unverified", async () => ({ released: bookings.releaseUnverified(2) ?? 0 }));

  // Connected apps: webhook delivery with retries (dead-lettered after max attempts).
  T("webhook.deliver", async (t) => {
    const h = db.prepare("SELECT * FROM webhooks WHERE id = ?").get(t.payload.hook_id); if (!h) return { skipped: "webhook removed" };
    const r = await fetch(h.url, { method: "POST", headers: { "content-type": "application/json", "x-engine-signature": sign(h.secret, t.payload.body), "x-engine-delivery": t.id }, body: t.payload.body, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return { status: r.status };
  });
  // Any AI job: summaries, drafts, blog posts, replies... (other AI staff can also claim tasks via the API instead).
  T("ai.run", async (t) => {
    const { instructions, input = "", purpose = "task" } = t.payload;
    if (!instructions) { const e = new Error("payload.instructions required"); e.retry = false; throw e; }
    const r = await complete(db, t.tenant_id, books[t.tenant_id]?.ai || {}, [{ role: "system", content: instructions }, { role: "user", content: typeof input === "string" ? input : JSON.stringify(input) }], purpose);
    if (t.payload.review !== false) tasks.add(t.tenant_id, { type: "review.ai_output", assignee: "staff", title: `Review AI output: ${t.title || purpose}`, payload: { from_task: t.id, text: r.text }, created_by: t.id });
    return { text: r.text, provider: r.provider };
  });
  // Delayed or scheduled custom events ("in 3 days, fire followup.due").
  T("event.fire", async (t) => { const r = await engine.handleEvent(t.tenant_id, t.payload); return { actions: r.actions?.length ?? 0 }; });
  // Call another app (HTTPS only, signed with the tenant's first webhook secret if any).
  T("http.call", async (t) => {
    const { url, method = "POST", body = {} } = t.payload;
    if (!/^https:\/\//.test(url || "")) { const e = new Error("https URL required"); e.retry = false; throw e; }
    const raw = JSON.stringify(body), secret = db.prepare("SELECT secret FROM webhooks WHERE tenant_id = ? LIMIT 1").get(t.tenant_id)?.secret;
    const r = await fetch(url, { method, headers: { "content-type": "application/json", ...(secret ? { "x-engine-signature": sign(secret, raw) } : {}) }, body: method === "GET" ? undefined : raw, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return { status: r.status, body: (await r.text()).slice(0, 2000) };
  });

  // System: backups, privacy retention, housekeeping.
  T("system.backup", async () => backup(db));
  T("privacy.purge", async (t) => {
    const days = books[t.tenant_id]?.compliance?.retention_days ?? 730;
    const old = db.prepare(`SELECT id FROM contacts c WHERE tenant_id = ? AND updated_at < datetime('now', ?) AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.contact_id = c.id AND b.status IN ('booked','pending') AND b.start >= date('now'))`).all(t.tenant_id, `-${days} days`);
    for (const { id } of old) deleteContact(db, t.tenant_id, id);
    db.prepare("DELETE FROM agent_log WHERE tenant_id = ? AND at < datetime('now', ?)").run(t.tenant_id, `-${days} days`);
    return { deleted_contacts: old.length, retention_days: days };
  });
  T("system.sweep", async () => { security.sweep(); db.prepare("DELETE FROM task_log WHERE at < datetime('now', '-90 days')").run(); db.prepare("DELETE FROM tasks WHERE status IN ('done','cancelled') AND updated_at < datetime('now', '-90 days')").run(); return { ok: true }; });

  // Alert a person when a task gives up.
  tasks.onFailed((t, err) => { if (t.assignee === "engine" && t.type !== "webhook.deliver") tasks.add(t.tenant_id, { type: "alert.task_failed", assignee: "staff", title: `Something failed: ${t.type}`, payload: { task_id: t.id, error: String(err).slice(0, 500) }, created_by: "engine" }); });

  // Make sure each repeating job exists once per tenant.
  function ensureSchedules() {
    const per = [["scan.reminders", "15m"], ["scan.ended", "15m"], ["bookings.release_unverified", "5m"], ["privacy.purge", "1d"]];
    const sys = [["system.backup", "1d"], ["system.sweep", "1h"]];
    const ensure = (tenant, type, every) => {
      const live = db.prepare("SELECT 1 FROM tasks WHERE tenant_id = ? AND type = ? AND status IN ('queued','retry','running')").get(tenant, type);
      if (!live) tasks.add(tenant, { type, repeat_every: every, created_by: "schedule", priority: 8 });
    };
    for (const t of Object.keys(books)) for (const [type, every] of per) if (type !== "privacy.purge" || books[t].compliance) ensure(t, type, every);
    for (const [type, every] of sys) ensure("_system", type, every);
  }
  return { ensureSchedules };
}

function deleteContact(db, tenantId, id) {
  for (const tbl of ["events", "jobs", "messages", "agent_log"]) db.prepare(`DELETE FROM ${tbl} WHERE tenant_id = ? AND contact_id = ?`).run(tenantId, id);
  db.prepare("UPDATE bookings SET contact_id = NULL, notes = 'customer deleted' WHERE tenant_id = ? AND contact_id = ?").run(tenantId, id);
  db.prepare("UPDATE orders SET contact_id = NULL, address = '' WHERE tenant_id = ? AND contact_id = ?").run(tenantId, id);
  return db.prepare("DELETE FROM contacts WHERE tenant_id = ? AND id = ?").run(tenantId, id).changes;
}

module.exports = { registerOps, deleteContact };
