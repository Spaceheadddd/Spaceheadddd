// Core: event -> rulebook -> state change -> actions + timers. No AI, no guessing.
const { newId } = require("./db");
const { parseDuration, render } = require("./rules");
const { sendEmail } = require("./channels");
const { emit } = require("./webhooks");
const { tenantMode } = require("./mode");

const SCALE = Number(process.env.TIME_SCALE || 1); // tests use a tiny scale so "24h" passes in milliseconds

function createEngine(db, books) {
  const q = {
    findContact: db.prepare("SELECT * FROM contacts WHERE tenant_id = ? AND email = ?"),
    getContact: db.prepare("SELECT * FROM contacts WHERE tenant_id = ? AND id = ?"),
    insertContact: db.prepare("INSERT INTO contacts (id, tenant_id, email, phone, name, source, consent, data) VALUES (?,?,?,?,?,?,?,?)"),
    updateContact: db.prepare("UPDATE contacts SET phone = COALESCE(?, phone), name = COALESCE(?, name), consent = MAX(consent, ?), data = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"),
    setState: db.prepare("UPDATE contacts SET state = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"),
    logEvent: db.prepare("INSERT INTO events (tenant_id, contact_id, type, data) VALUES (?,?,?,?)"),
    addJob: db.prepare("INSERT INTO jobs (tenant_id, contact_id, template, run_at, cancel_if_state) VALUES (?,?,?,?,?)"),
    dueJobs: db.prepare("SELECT * FROM jobs WHERE status = 'pending' AND run_at <= ? ORDER BY run_at LIMIT 100"),
    markJob: db.prepare("UPDATE jobs SET status = ? WHERE id = ?"),
    cancelJobs: db.prepare("UPDATE jobs SET status = 'cancelled' WHERE contact_id = ? AND status = 'pending'"),
    cancelJobsT: db.prepare("UPDATE jobs SET status = 'cancelled' WHERE contact_id = ? AND status = 'pending' AND template = ?"),
    logMsg: db.prepare("INSERT INTO messages (tenant_id, contact_id, channel, to_addr, subject, body, status) VALUES (?,?,?,?,?,?,?)"),
  };

  function upsertContact(tenantId, c, source) {
    const email = (c.email || "").trim().toLowerCase() || null;
    let row = email ? q.findContact.get(tenantId, email) : null;
    if (!row) {
      const id = newId("ct");
      q.insertContact.run(id, tenantId, email, c.phone || null, c.name || null, source || null, c.consent ? 1 : 0, JSON.stringify(c.data || {}));
      return { row: q.getContact.get(tenantId, id), created: true };
    }
    const data = { ...JSON.parse(row.data || "{}"), ...(c.data || {}) };
    q.updateContact.run(c.phone || null, c.name || null, c.consent ? 1 : 0, JSON.stringify(data), row.id);
    return { row: q.getContact.get(tenantId, row.id), created: false };
  }

  async function deliver(book, contact, templateName, extra = {}) {
    const t = book.templates[templateName];
    if (contact.unsubscribed) return "skipped: unsubscribed";
    if (t.promotional && book.compliance.consent_required && !contact.consent) return "skipped: no consent";
    if (!contact.email) return "skipped: no email";
    const vars = { ...JSON.parse(contact.data || "{}"), ...extra, name: contact.name || "there", business: book.name, email: contact.email };
    const subject = render(t.subject, vars);
    const text = render(t.body, vars) + `\n\n--\n${book.name}\n` + (process.env.PUBLIC_URL ? `Unsubscribe: ${process.env.PUBLIC_URL}/u/${book.tenant}/${contact.id}` : `To stop these emails reply "unsubscribe".`);
    const mode = tenantMode(book);
    const r = mode === "live" ? await sendEmail({ to: contact.email, subject, text }) : { channel: "email", status: `${mode} (not sent)` };
    q.logMsg.run(book.tenant, contact.id, r.channel, contact.email, subject, text, r.status);
    await emit(db, book.tenant, "message.sent", { contact_id: contact.id, template: templateName, channel: r.channel });
    return r.status;
  }

  async function handleEvent(tenantId, { type, contact = {}, data = {}, source }) {
    const book = books[tenantId];
    if (!book) throw Object.assign(new Error("unknown tenant"), { status: 404 });
    const { row, created } = upsertContact(tenantId, { ...contact, data: { ...(contact.data || {}), ...data } }, source || type);
    q.logEvent.run(tenantId, row.id, type, JSON.stringify(data));
    if (created) await emit(db, tenantId, "lead.captured", { contact_id: row.id, email: row.email, source: row.source });

    const actions = book.events[type] || [];
    const results = [];
    let current = row;
    for (const a of actions) {
      if (a.set_state) {
        const from = current.state;
        q.setState.run(a.set_state, current.id);
        current = q.getContact.get(tenantId, current.id);
        if (from !== a.set_state) await emit(db, tenantId, "contact.state_changed", { contact_id: current.id, from, to: a.set_state });
        results.push({ set_state: a.set_state });
      } else if (a.send) {
        results.push({ send: a.send, result: await deliver(book, current, a.send, data) });
      } else if (a.notify && book.notify?.email) {
        const subject = render(a.notify, { ...data, name: current.name || current.email });
        const r = tenantMode(book) === "live" ? await sendEmail({ to: book.notify.email, subject, text: `${subject}\n\nContact: ${current.name || ""} ${current.email || ""} ${current.phone || ""}\nEvent: ${type}` }) : { channel: "email", status: `${tenantMode(book)} (not sent)` };
        q.logMsg.run(tenantId, current.id, r.channel, book.notify.email, subject, "(business alert)", r.status);
        results.push({ notify: r.status });
      } else if (a.schedule) {
        const runAt = Date.now() + parseDuration(a.schedule.after) * SCALE;
        q.addJob.run(tenantId, current.id, a.schedule.template, runAt, JSON.stringify(a.schedule.cancel_if_state));
        results.push({ scheduled: a.schedule.template, after: a.schedule.after });
      } else if (a.cancel_scheduled) {
        if (a.cancel_scheduled === "all") q.cancelJobs.run(current.id);
        else for (const t of a.cancel_scheduled) q.cancelJobsT.run(current.id, t);
        results.push({ cancelled: a.cancel_scheduled });
      }
    }
    return { contact: publicContact(current), actions: results };
  }

  // Timer loop: send due jobs unless the contact has moved to a cancelling state.
  async function runDueJobs(now = Date.now()) {
    let done = 0;
    for (const j of q.dueJobs.all(now)) {
      const book = books[j.tenant_id];
      const c = q.getContact.get(j.tenant_id, j.contact_id);
      if (!book || !c) { q.markJob.run("failed", j.id); continue; }
      if (JSON.parse(j.cancel_if_state).includes(c.state)) { q.markJob.run("cancelled", j.id); continue; }
      const r = await deliver(book, c, j.template);
      q.markJob.run(String(r).startsWith("skipped") ? "skipped" : "done", j.id);
      done++;
    }
    return done;
  }

  function startTimers(ms = 1000) {
    let busy = false;
    return setInterval(async () => { if (busy) return; busy = true; try { await runDueJobs(); } finally { busy = false; } }, ms);
  }

  return { handleEvent, runDueJobs, startTimers, upsertContact, deliver };
}

const publicContact = (c) => c && ({ id: c.id, email: c.email, phone: c.phone, name: c.name, state: c.state, source: c.source, consent: !!c.consent, unsubscribed: !!c.unsubscribed, data: JSON.parse(c.data || "{}"), created_at: c.created_at, updated_at: c.updated_at });

module.exports = { createEngine, publicContact };
