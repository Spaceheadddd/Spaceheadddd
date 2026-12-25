// Bookings: one calendar per business that every channel writes to (online, AI agent, phone, walk-in, manual, external).
// Times are stored as the business's local wall-clock time ("2026-12-26T10:30"), which suits single-location businesses.
const crypto = require("crypto");
const chrono = require("chrono-node");
const ics = require("ics");
const { newId } = require("./db");
const { tenantMode } = require("./mode");
const { sendEmail } = require("./channels");

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const pad = (n) => String(n).padStart(2, "0");
const toMin = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
const fromMin = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const dateStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const ACTIVE = ["booked", "arrived", "in_progress"];

// Current local date/time in the business's timezone.
function nowLocal(tz = "Australia/Sydney", now = new Date()) {
  if (process.env.ENGINE_LOCAL_NOW) { const [d, h] = process.env.ENGINE_LOCAL_NOW.split("T"); return { date: d, minutes: toMin(h) }; } // tests
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-AU", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: (+p.hour % 24) * 60 + +p.minute };
}

// "saturday 11am", "tomorrow 2:30pm", "fri 4pm" -> { date, time } (next matching day, local)
// Texting shorthand -> words the date parser knows.
const SHORT = [[/\btm+r+w+\b|\btmo+\b|\b2moro+w?\b|\btomoz\b/gi, "tomorrow"], [/\btdy\b|\b2day\b/gi, "today"], [/\barvo\b/gi, "afternoon"], [/\btonite\b|\b2nite\b/gi, "tonight"],
  [/\bnxt\b/gi, "next"], [/\bwknd\b|\bwkend\b/gi, "weekend"], [/\bmon\b(?!th)/gi, "monday"], [/\btues?\b/gi, "tuesday"], [/\bwed\b/gi, "wednesday"], [/\bthu(rs?)?\b/gi, "thursday"], [/\bfri\b/gi, "friday"], [/\bsat\b/gi, "saturday"], [/\bsun\b/gi, "sunday"],
  [/\b(\d{1,2})\s?(ish)\b/gi, "$1"], [/\b(\d{1,2}(:\d{2})?)\s?(p|a)\b/gi, "$1$3m"]];
const unshort = (s) => SHORT.reduce((x, [r, w]) => x.replace(r, w), String(s || ""));
function parseWhen(text, tz) {
  text = unshort(text);
  const { date: today, minutes } = nowLocal(tz);
  const ref = new Date(`${today}T${fromMin(minutes)}:00`);
  const r = chrono.en.parse(text, ref, { forwardDate: true })[0];
  if (r && r.start.isCertain("hour")) {
    const d = r.start.date();
    if (!r.start.isCertain("day") && !r.start.isCertain("weekday") && d < ref) d.setDate(d.getDate() + 1);
    return { date: dateStr(d), time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
  }
  return parseWhenBasic(text, tz);
}
function parseWhenBasic(text, tz) {
  const s = text.toLowerCase();
  const tm = /(\d{1,2})(?::(\d{2}))?\s?(am|pm)/.exec(s);
  const { date: today } = nowLocal(tz);
  const base = new Date(today + "T12:00:00");
  let d = null;
  if (/\btoday|tonight\b/.test(s)) d = new Date(base);
  else if (/\btomorrow\b/.test(s)) { d = new Date(base); d.setDate(d.getDate() + 1); }
  else { const i = DAYS.findIndex((x) => new RegExp(`\\b${x}[a-z]*\\b`).test(s)); if (i >= 0) { d = new Date(base); const diff = (i - d.getDay() + 7) % 7 || 7; d.setDate(d.getDate() + (d.getDay() === i && !/next/.test(s) ? 0 : diff)); } }
  if (!d || !tm) return null;
  let h = +tm[1] % 12 + (tm[3] === "pm" ? 12 : 0);
  return { date: dateStr(d), time: `${pad(h)}:${tm[2] || "00"}` };
}

function createBookings(db, books, engine) {
  const q = {
    overlap: db.prepare(`SELECT id FROM bookings WHERE tenant_id = ? AND staff = ? AND status IN ('booked','arrived','in_progress') AND start < ? AND end > ? AND id != ?`),
    insert: db.prepare("INSERT INTO bookings (id, tenant_id, contact_id, service, staff, start, end, status, source, notes) VALUES (?,?,?,?,?,?,?,?,?,?)"),
    get: db.prepare("SELECT * FROM bookings WHERE tenant_id = ? AND id = ?"),
    day: db.prepare("SELECT b.*, c.name, c.email, c.phone FROM bookings b LEFT JOIN contacts c ON c.id = b.contact_id WHERE b.tenant_id = ? AND substr(b.start,1,10) = ? ORDER BY b.start"),
    waiting: db.prepare("SELECT b.*, c.name FROM bookings b LEFT JOIN contacts c ON c.id = b.contact_id WHERE b.tenant_id = ? AND b.status = 'waiting' ORDER BY b.created_at"),
  };
  const cfg = (t) => { const b = books[t]?.booking; if (!b) throw Object.assign(new Error("bookings not set up for this business"), { status: 400 }); return b; };
  const service = (c, id) => { const s = c.services[id] || Object.entries(c.services).find(([, v]) => v.name.toLowerCase() === String(id).toLowerCase())?.[1]; if (!s) throw Object.assign(new Error(`unknown service "${id}"`), { status: 400 }); return { id: c.services[id] ? id : Object.keys(c.services).find((k) => c.services[k] === s), ...s }; };
  const staffFor = (c, svcId) => c.staff.filter((s) => !s.services || s.services.includes(svcId));
  const hoursOn = (c, staff, date) => { if ((c.closed_dates || []).includes(date) || (staff.away || []).includes(date)) return null; const day = DAYS[new Date(date + "T12:00:00").getDay()]; const h = (staff.hours || c.hours)[day]; return h && h !== "closed" ? h.split("-").map(toMin) : null; };

  // Free start times for a service on a date (optionally for one staff member).
  function availability(tenant, { date, service: svcId, staff: staffId }) {
    const c = cfg(tenant), svc = service(c, svcId), out = [];
    const now = nowLocal(c.timezone);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) throw Object.assign(new Error("date must be YYYY-MM-DD"), { status: 400 });
    for (const st of staffFor(c, svc.id).filter((s) => !staffId || s.id === staffId)) {
      const h = hoursOn(c, st, date); if (!h) continue;
      for (let m = h[0]; m + svc.minutes <= h[1]; m += c.slot_minutes || 15) {
        if (date === now.date && m < now.minutes + (c.min_notice_minutes ?? 30)) continue;
        if (date < now.date) continue;
        const start = `${date}T${fromMin(m)}`, end = `${date}T${fromMin(m + svc.minutes + (c.buffer_minutes || 0))}`;
        if (!q.overlap.get(tenant, st.id, end, start, "")?.id) out.push({ start, staff: st.id, staff_name: st.name });
      }
    }
    return out.sort((a, b) => a.start.localeCompare(b.start));
  }

  // Next few free times across the coming days (used by the AI receptionist).
  // Spread out (at least `gap` minutes apart, max 3 per day) so the customer gets a real choice.
  function nextFree(tenant, svcId, days = 7, max = 6, { date, gap = 90, between } = {}) {
    const c = cfg(tenant); const res = []; const d = new Date((date || nowLocal(c.timezone).date) + "T12:00:00");
    for (let i = 0; i < (date ? 1 : days) && res.length < max; i++, d.setDate(d.getDate() + 1)) {
      let last = -1e9, perDay = 0;
      for (const s of availability(tenant, { date: dateStr(d), service: svcId || Object.keys(c.services)[0] })) {
        const m = toMin(s.start.slice(11));
        if (between && (m < between[0] || m >= between[1])) continue;
        if (m - last >= gap && perDay < (date ? max : 3)) { res.push(s); last = m; perDay++; }
        if (res.length >= max) break;
      }
    }
    return res;
  }

  // Create a booking from any channel. Refuses double-bookings (409) and suggests alternatives.
  async function create(tenant, { contact = {}, service: svcId, start, staff: staffId, source = "manual", notes = "", status = "booked", verified = false, quiet = false }) {
    const c = cfg(tenant), svc = service(c, svcId);
    const date = start.slice(0, 10), m = toMin(start.slice(11, 16));
    const end = `${date}T${fromMin(m + svc.minutes + (c.buffer_minutes || 0))}`;
    const candidates = staffFor(c, svc.id).filter((s) => !staffId || s.id === staffId);
    const st = candidates.find((s) => { const h = hoursOn(c, s, date); return h && m >= h[0] && m + svc.minutes <= h[1] && !q.overlap.get(tenant, s.id, end, start, "")?.id; });
    if (!st) {
      const alt = [...new Set(availability(tenant, { date, service: svc.id, staff: staffId }).map((a) => a.start))].filter((s) => Math.abs(toMin(s.slice(11)) - m) <= 180).slice(0, 4);
      throw Object.assign(new Error("that time is not available"), { status: 409, alternatives: alt });
    }
    const perDay = db.prepare("SELECT COUNT(*) n FROM bookings b JOIN contacts c ON c.id = b.contact_id WHERE b.tenant_id = ? AND c.email = ? AND date(b.created_at) = date('now') AND b.status != 'cancelled'").get(tenant, (contact.email || "").toLowerCase()).n;
    if (contact.email && ["online", "agent"].includes(source) && perDay >= (c.max_bookings_per_customer_per_day || 3)) throw Object.assign(new Error("too many bookings for this customer today"), { status: 429 });
    const { row } = engine.upsertContact(tenant, contact, source);
    const cdata = JSON.parse(row.data || "{}");
    if (["online", "agent"].includes(source) && c.require_verification && status === "booked" && !verified && !cdata.email_verified) status = "pending";
    const id = newId("bk");
    q.insert.run(id, tenant, row.id, svc.id, st.id, start, end, status, source, notes);
    db.prepare("UPDATE bookings SET manage_token = ? WHERE id = ?").run(crypto.randomBytes(16).toString("hex"), id);
    if (!quiet) await email(tenant, id, status === "pending" ? "verify" : "confirmed");
    await engine.handleEvent(tenant, { type: "booking.created", contact: { email: row.email }, data: { booking_id: id, time: human(start), service: svc.name, staff: st.name, source } }).catch(() => {});
    return view(q.get.get(tenant, id), c);
  }

  // Walk-in: seat now if someone is free, otherwise join the waiting list with an estimated wait.
  async function walkIn(tenant, { contact = {}, service: svcId }) {
    const c = cfg(tenant), svc = service(c, svcId), now = nowLocal(c.timezone);
    const start = `${now.date}T${fromMin(Math.ceil(now.minutes / 5) * 5)}`;
    try { return { seated: true, booking: await create(tenant, { contact, service: svc.id, start, source: "walk_in", status: "arrived" }) }; }
    catch (e) {
      if (e.status !== 409) throw e;
      const { row } = engine.upsertContact(tenant, contact, "walk_in");
      const id = newId("bk");
      q.insert.run(id, tenant, row.id, svc.id, null, start, start, "waiting", "walk_in", "");
      const next = availability(tenant, { date: now.date, service: svc.id })[0];
      return { seated: false, position: q.waiting.all(tenant).length, estimated_start: next?.start || null, booking: view(q.get.get(tenant, id), c) };
    }
  }

  // Status changes: arrived, in_progress, completed, no_show, cancelled; or reschedule with a new start.
  async function update(tenant, id, { status, start, staff }) {
    const c = cfg(tenant); const b = q.get.get(tenant, id);
    if (!b) throw Object.assign(new Error("booking not found"), { status: 404 });
    if (status === "cancelled") return cancel(tenant, id, { by: "staff" });
    if (start || staff) {
      db.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ?").run(id); // free the old slot while checking
      try { const nb = await create(tenant, { contact: { email: db.prepare("SELECT email FROM contacts WHERE id = ?").get(b.contact_id)?.email }, service: b.service, start: start || b.start, staff: staff || b.staff, source: b.source, notes: b.notes, verified: b.status === "booked", quiet: true }); db.prepare("UPDATE bookings SET notes = 'rescheduled to ' || ? WHERE id = ?").run(nb.id, id); return nb; }
      catch (e) { db.prepare("UPDATE bookings SET status = ? WHERE id = ?").run(b.status, id); throw e; }
    }
    if (!["booked", "arrived", "in_progress", "completed", "no_show", "cancelled"].includes(status)) throw Object.assign(new Error("bad status"), { status: 400 });
    db.prepare("UPDATE bookings SET status = ? WHERE id = ?").run(status, id);
    const email = db.prepare("SELECT email FROM contacts WHERE id = ?").get(b.contact_id)?.email;
    const ev = { completed: "booking.completed", no_show: "booking.no_show", cancelled: "booking.cancelled" }[status];
    if (ev) await engine.handleEvent(tenant, { type: ev, contact: { email }, data: { booking_id: id } }).catch(() => {});
    if (status === "cancelled" || status === "completed" || status === "no_show") await seatWaiting(tenant);
    return view(q.get.get(tenant, id), c);
  }

  // When a chair frees up, seat the first person waiting.
  async function seatWaiting(tenant) {
    const c = cfg(tenant), w = q.waiting.all(tenant)[0]; if (!w) return null;
    const now = nowLocal(c.timezone), start = `${now.date}T${fromMin(Math.ceil(now.minutes / 5) * 5)}`, svc = service(c, w.service);
    const end = `${now.date}T${fromMin(toMin(start.slice(11)) + svc.minutes)}`;
    const st = staffFor(c, svc.id).find((s) => !q.overlap.get(tenant, s.id, end, start, w.id)?.id && hoursOn(c, s, now.date));
    if (!st) return null;
    db.prepare("UPDATE bookings SET status = 'arrived', staff = ?, start = ?, end = ? WHERE id = ?").run(st.id, start, end, w.id);
    return w.id;
  }

  // Confirmation emails (with calendar invite). In test/shadow mode they are stored, not sent.
  async function email(tenant, id, kind) {
    const c = cfg(tenant), book = books[tenant], b = db.prepare("SELECT b.*, k.email, k.name FROM bookings b LEFT JOIN contacts k ON k.id = b.contact_id WHERE b.id = ?").get(id);
    if (!b?.email) return;
    if (JSON.parse(db.prepare("SELECT data FROM contacts WHERE id = ?").get(b.contact_id)?.data || "{}").email_bounced) {
      db.prepare("INSERT INTO messages (tenant_id, contact_id, channel, to_addr, subject, body, status, direction) VALUES (?,?,?,?,?,?,?, 'out')").run(tenant, b.contact_id, "email", b.email, kind, "not sent: email address bounced", "skipped (bounced)");
      return;
    }
    const base = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || "http://localhost:" + (process.env.PORT || 8787);
    const svc = c.services[b.service]?.name || b.service, when = human(b.start), who = c.staff.find((s) => s.id === b.staff)?.name;
    const manage = `${base}/m/${b.manage_token}`, pol = book.policies?.cancellation || (c.cancellation_hours ? `Please give ${c.cancellation_hours} hours notice to cancel or change.` : "");
    const subject = { verify: `Please confirm your booking at ${book.name}`, confirmed: `Booking confirmed: ${svc}, ${when}`, cancelled: `Booking cancelled: ${svc}, ${when}`, rescheduled: `Booking moved: ${svc}, ${when}`, reminder: `Reminder: ${svc} ${when}`, verify_nudge: `Reminder: please confirm your booking at ${book.name}`, released: `We've released your unconfirmed booking at ${book.name}` }[kind];
    const lines = {
      verify: [`Hi ${b.name || "there"},`, `Please confirm your booking for ${svc}${who ? ` with ${who}` : ""} on ${when}:`, `${base}/v/${b.manage_token}`, "Unconfirmed bookings are released after 2 hours."],
      confirmed: [`Hi ${b.name || "there"},`, `You're booked in for ${svc}${who ? ` with ${who}` : ""} on ${when} at ${book.name}.`, `Change or cancel: ${manage}`, pol],
      cancelled: [`Hi ${b.name || "there"},`, `Your ${svc} booking on ${when} has been cancelled.`, b.late_cancel ? (book.policies?.late_cancellation_fee ? `As this was within the notice period, a late cancellation fee may apply: ${book.policies.late_cancellation_fee}.` : "") : "", `Book again any time: ${base}/demo/${tenant}`],
      rescheduled: [`Hi ${b.name || "there"},`, `Your booking has moved to ${when}.`, `Change or cancel: ${manage}`],
      reminder: [`Hi ${b.name || "there"},`, `Just a reminder: ${svc}${who ? ` with ${who}` : ""} on ${when} at ${book.name}.`, `Can't make it? Change or cancel here: ${manage}`, pol],
      verify_nudge: [`Hi ${b.name || "there"},`, `We're holding ${svc} on ${when} for you, but it isn't confirmed yet. Tap to confirm:`, `${base}/v/${b.manage_token}`, "If you didn't make this booking, you can ignore this email."],
      released: [`Hi ${b.name || "there"},`, `We didn't get a confirmation for ${svc} on ${when}, so we've released the time.`, `Still want it? Tap here and we'll confirm it if it's still free: ${base}/v/${b.manage_token}`],
    }[kind].filter(Boolean).join("\n\n");
    let attachments;
    if (kind === "confirmed" || kind === "rescheduled" || kind === "reminder") {
      const [y, mo, d] = b.start.slice(0, 10).split("-").map(Number), [h, mi] = b.start.slice(11).split(":").map(Number), [eh, em] = b.end.slice(11).split(":").map(Number);
      const ev = ics.createEvent({ start: [y, mo, d, h, mi], startInputType: "local", end: [y, mo, d, eh, em], endInputType: "local", title: `${svc} - ${book.name}`, description: `Manage: ${manage}`, uid: `${b.id}@growth-engine` });
      if (!ev.error) attachments = [{ filename: "booking.ics", content: ev.value, contentType: "text/calendar" }];
    }
    const mode = tenantMode(book);
    const r = mode === "live" ? await sendEmail({ to: b.email, subject, text: lines, attachments }) : { channel: "email", status: `${mode} (not sent)` };
    db.prepare("INSERT INTO messages (tenant_id, contact_id, channel, to_addr, subject, body, status, direction) VALUES (?,?,?,?,?,?,?, 'out')").run(tenant, b.contact_id, r.channel, b.email, subject, lines + (attachments ? "\n\n[attached: booking.ics]" : ""), r.status);
  }

  // Customer clicks the link in the email.
  // Confirm link from the email. Every situation gets a clear outcome:
  // confirmed | already_confirmed | reconfirmed (expired but the time was still free) | expired_taken | cancelled | past | completed
  async function verify(token) {
    const b = db.prepare("SELECT * FROM bookings WHERE manage_token = ?").get(String(token || ""));
    if (!b) throw Object.assign(new Error("This link isn't valid. It may have been copied incompletely."), { status: 404 });
    const c = cfg(b.tenant_id), now = nowLocal(c.timezone), nowIso = `${now.date}T${fromMin(now.minutes)}`;
    const markVerified = () => { const k = db.prepare("SELECT data FROM contacts WHERE id = ?").get(b.contact_id); if (!k) return; const d = JSON.parse(k.data || "{}"); d.email_verified = new Date().toISOString(); db.prepare("UPDATE contacts SET data = ? WHERE id = ?").run(JSON.stringify(d), b.contact_id); };
    const out = (outcome, extra = {}) => ({ outcome, ...view(q.get.get(b.tenant_id, b.id), c), ...extra });
    if (b.start < nowIso && ["pending", "cancelled"].includes(b.status)) return out("past");
    if (b.status === "booked" || b.status === "arrived") { markVerified(); return out("already_confirmed"); }
    if (["completed", "no_show"].includes(b.status)) return out("completed");
    if (b.status === "pending") {
      db.prepare("UPDATE bookings SET status = 'booked' WHERE id = ? AND status = 'pending'").run(b.id);
      markVerified(); await email(b.tenant_id, b.id, "confirmed");
      await engine.handleEvent(b.tenant_id, { type: "booking.verified", contact: { email: db.prepare("SELECT email FROM contacts WHERE id = ?").get(b.contact_id)?.email }, data: { booking_id: b.id } }).catch(() => {});
      return out("confirmed");
    }
    if (b.status === "cancelled" && /not confirmed in time/.test(b.notes || "")) {
      // Released for not confirming: if the time is still free, confirm it anyway.
      const clash = q.overlap.get(b.tenant_id, b.staff, b.end, b.start, b.id)?.id;
      if (!clash) {
        db.prepare("UPDATE bookings SET status = 'booked', notes = 'confirmed after release' WHERE id = ?").run(b.id);
        markVerified(); await email(b.tenant_id, b.id, "confirmed");
        return out("reconfirmed");
      }
      markVerified();
      const alt = [...new Set(availability(b.tenant_id, { date: b.start.slice(0, 10), service: b.service }).map((a) => a.start))].slice(0, 4);
      return out("expired_taken", { alternatives: alt });
    }
    return out("cancelled");
  }

  // Send the confirm link again (limited, so it can't be used to spam someone).
  async function resendVerification(tenant, id) {
    const b = q.get.get(tenant, id);
    if (!b) throw Object.assign(new Error("booking not found"), { status: 404 });
    if (b.status !== "pending") return { sent: false, reason: `booking is ${b.status}` };
    const n = db.prepare("SELECT COUNT(*) n FROM messages WHERE tenant_id = ? AND contact_id = ? AND subject LIKE 'Please confirm%' AND at > datetime('now','-1 hour')").get(tenant, b.contact_id).n;
    if (n >= 3) return { sent: false, reason: "already sent 3 times this hour" };
    await email(tenant, id, "verify");
    return { sent: true };
  }

  // Cancel by customer (link or AI) or staff. Inside the notice period it is flagged as a late cancellation.
  async function cancel(tenant, id, { by = "customer" } = {}) {
    const c = cfg(tenant), b = q.get.get(tenant, id);
    if (!b) throw Object.assign(new Error("booking not found"), { status: 404 });
    if (["cancelled", "completed", "no_show"].includes(b.status)) return view(b, c);
    const now = nowLocal(c.timezone), startMin = (new Date(b.start + ":00") - new Date(`${now.date}T${fromMin(now.minutes)}:00`)) / 60000;
    const late = by === "customer" && c.cancellation_hours && startMin < c.cancellation_hours * 60 ? 1 : 0;
    db.prepare("UPDATE bookings SET status = 'cancelled', late_cancel = ? WHERE id = ?").run(late, id);
    const em = db.prepare("SELECT email FROM contacts WHERE id = ?").get(b.contact_id)?.email;
    await engine.handleEvent(tenant, { type: "booking.cancelled", contact: { email: em }, data: { booking_id: id, late: !!late, by } }).catch(() => {});
    await email(tenant, id, "cancelled");
    await seatWaiting(tenant);
    return { ...view(q.get.get(tenant, id), c), late_cancel: !!late };
  }

  // Release unconfirmed bookings after a while (run from the timer loop).
  // Unconfirmed bookings: one reminder after 45 minutes, released after `hours` (or 30 min before the start,
  // whichever is sooner) so the time goes back on sale. The customer is told, with a way back.
  async function releaseUnverified(hours = 2) {
    let released = 0, nudged = 0;
    for (const b of db.prepare("SELECT b.*, (julianday('now') - julianday(b.created_at)) * 1440 AS age FROM bookings b WHERE b.status = 'pending'").all()) {
      const c = books[b.tenant_id]?.booking; if (!c) continue;
      const now = nowLocal(c.timezone), minsToStart = (new Date(b.start + ":00") - new Date(`${now.date}T${fromMin(now.minutes)}:00`)) / 60000;
      if (b.age >= hours * 60 || minsToStart <= 30) {
        db.prepare("UPDATE bookings SET status = 'cancelled', notes = 'not confirmed in time' WHERE id = ? AND status = 'pending'").run(b.id);
        await email(b.tenant_id, b.id, "released"); released++;
        await seatWaiting(b.tenant_id);
      } else if (b.age >= 45 && !db.prepare("SELECT 1 FROM messages WHERE contact_id = ? AND subject LIKE 'Reminder: please confirm%' AND at >= ?").get(b.contact_id, b.created_at)) {
        await email(b.tenant_id, b.id, "verify_nudge"); nudged++;
      }
    }
    return { released, nudged };
  }

  // A customer's upcoming bookings (for "cancel my booking", "move my appointment", and memory).
  function upcoming(tenant, contactId) {
    const c = cfg(tenant), now = nowLocal(c.timezone);
    return db.prepare("SELECT * FROM bookings WHERE tenant_id = ? AND contact_id = ? AND status IN ('booked','pending') AND start >= ? ORDER BY start").all(tenant, contactId, `${now.date}T00:00`).map((b) => view(b, c));
  }
  function history(tenant, contactId) {
    const c = books[tenant]?.booking; if (!c) return [];
    return db.prepare("SELECT * FROM bookings WHERE tenant_id = ? AND contact_id = ? ORDER BY start DESC LIMIT 5").all(tenant, contactId).map((b) => view(b, c));
  }

  function daySheet(tenant, date) {
    const c = cfg(tenant);
    return { date, bookings: q.day.all(tenant, date).filter((b) => b.status !== "waiting").map((b) => view(b, c)), waiting: q.waiting.all(tenant).map((b) => view(b, c)) };
  }

  // iCalendar feed so staff can see the calendar on their phones (Google/Apple/Outlook "subscribe to calendar").
  function ical(tenant) {
    const c = cfg(tenant), rows = db.prepare("SELECT b.*, c.name FROM bookings b LEFT JOIN contacts c ON c.id = b.contact_id WHERE b.tenant_id = ? AND b.status IN ('booked','arrived','in_progress','completed') ORDER BY start").all(tenant);
    const f = (s) => s.replace(/[-:]/g, "") + "00";
    return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//growth-engine//bookings//EN", `X-WR-TIMEZONE:${c.timezone}`,
      ...rows.flatMap((b) => ["BEGIN:VEVENT", `UID:${b.id}@growth-engine`, `DTSTART;TZID=${c.timezone}:${f(b.start)}`, `DTEND;TZID=${c.timezone}:${f(b.end)}`,
        `SUMMARY:${(c.services[b.service]?.name || b.service)} - ${b.name || "customer"} (${b.source})`, `DESCRIPTION:Staff: ${c.staff.find((s) => s.id === b.staff)?.name || "-"}`, "END:VEVENT"]),
      "END:VCALENDAR"].join("\r\n");
  }

  const view = (b, c) => b && ({ id: b.id, service: c.services[b.service]?.name || b.service, staff: c.staff.find((s) => s.id === b.staff)?.name || null, start: b.start, end: b.end, status: b.status, source: b.source, customer: b.name || undefined, notes: b.notes || undefined });
  // "anything Wednesday?" -> that date
  function dayFromText(tenant, text) { const w = parseWhen(text.replace(/\d{1,2}(:\d{2})?\s?(am|pm)/gi, "") + " 12pm", cfg(tenant).timezone); return w?.date || null; }
  return { email, verify, resendVerification, cancel, releaseUnverified, upcoming, history, byToken: (t) => db.prepare("SELECT * FROM bookings WHERE manage_token = ?").get(t), dayFromText, availability, nextFree, create, walkIn, update, daySheet, ical, parseWhen: (t, text) => parseWhen(text, cfg(t).timezone) };
}
const human = (start) => new Date(start + ":00").toLocaleString("en-AU", { weekday: "long", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
module.exports = { createBookings, parseWhen, nowLocal, unshort };
