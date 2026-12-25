// Bookings: one calendar per business that every channel writes to (online, AI agent, phone, walk-in, manual, external).
// Times are stored as the business's local wall-clock time ("2026-12-26T10:30"), which suits single-location businesses.
const { newId } = require("./db");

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
function parseWhen(text, tz) {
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
  function nextFree(tenant, svcId, days = 7, max = 6, { date, gap = 90 } = {}) {
    const c = cfg(tenant); const res = []; const d = new Date((date || nowLocal(c.timezone).date) + "T12:00:00");
    for (let i = 0; i < (date ? 1 : days) && res.length < max; i++, d.setDate(d.getDate() + 1)) {
      let last = -1e9, perDay = 0;
      for (const s of availability(tenant, { date: dateStr(d), service: svcId || Object.keys(c.services)[0] })) {
        const m = toMin(s.start.slice(11));
        if (m - last >= gap && perDay < (date ? max : 3)) { res.push(s); last = m; perDay++; }
        if (res.length >= max) break;
      }
    }
    return res;
  }

  // Create a booking from any channel. Refuses double-bookings (409) and suggests alternatives.
  async function create(tenant, { contact = {}, service: svcId, start, staff: staffId, source = "manual", notes = "", status = "booked" }) {
    const c = cfg(tenant), svc = service(c, svcId);
    const date = start.slice(0, 10), m = toMin(start.slice(11, 16));
    const end = `${date}T${fromMin(m + svc.minutes + (c.buffer_minutes || 0))}`;
    const candidates = staffFor(c, svc.id).filter((s) => !staffId || s.id === staffId);
    const st = candidates.find((s) => { const h = hoursOn(c, s, date); return h && m >= h[0] && m + svc.minutes <= h[1] && !q.overlap.get(tenant, s.id, end, start, "")?.id; });
    if (!st) {
      const alt = [...new Set(availability(tenant, { date, service: svc.id, staff: staffId }).map((a) => a.start))].filter((s) => Math.abs(toMin(s.slice(11)) - m) <= 180).slice(0, 4);
      throw Object.assign(new Error("that time is not available"), { status: 409, alternatives: alt });
    }
    const { row } = engine.upsertContact(tenant, contact, source);
    const id = newId("bk");
    q.insert.run(id, tenant, row.id, svc.id, st.id, start, end, status, source, notes);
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
    if (start || staff) {
      db.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ?").run(id); // free the old slot while checking
      try { const nb = await create(tenant, { contact: { email: db.prepare("SELECT email FROM contacts WHERE id = ?").get(b.contact_id)?.email }, service: b.service, start: start || b.start, staff: staff || b.staff, source: b.source, notes: b.notes }); db.prepare("UPDATE bookings SET notes = 'rescheduled to ' || ? WHERE id = ?").run(nb.id, id); return nb; }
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
  return { dayFromText, availability, nextFree, create, walkIn, update, daySheet, ical, parseWhen: (t, text) => parseWhen(text, cfg(t).timezone) };
}
const human = (start) => new Date(start + ":00").toLocaleString("en-AU", { weekday: "long", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
module.exports = { createBookings, parseWhen, nowLocal };
