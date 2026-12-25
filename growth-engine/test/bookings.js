// Bookings test: one calendar fed by online, phone, walk-in, manual and AI-agent bookings.
process.env.AI_FORCE = "mock";
process.env.ENGINE_LOCAL_NOW = "2027-01-05T10:00"; // a Tuesday, 10am in the shop
const assert = require("assert/strict");
const { serve } = require("@hono/node-server");
const { open } = require("../src/db");
const { createApp } = require("../src/server");
let pass = 0; const ok = (n) => { pass++; console.log("  PASS", n); };

(async () => {
  const { app } = createApp({ db: open(":memory:"), adminToken: "a", trustChatEmail: true });
  const srv = serve({ fetch: app.fetch, port: 0 }); await new Promise((r) => srv.once("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const req = async (m, p, body, key) => { const r = await fetch(base + p, { method: m, headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: body && JSON.stringify(body) }); return { status: r.status, body: r.headers.get("content-type")?.includes("json") ? await r.json() : await r.text() }; };
  const key = (await req("POST", "/admin/tenants/demo-barber/keys", {}, "a")).body.key;
  const T = "2027-01-06"; // Wednesday

  // 1. Availability
  let av = (await req("GET", `/b/demo-barber/availability?date=${T}&service=skin_fade`)).body;
  assert.equal(av[0].start, `${T}T09:00`); assert.ok(av.some((s) => s.staff === "alex"));
  ok(`availability: ${av.length} free skin-fade slots on ${T} across 2 staff`);

  // 2. Online booking, then the same time again goes to the second barber, then a third is refused with alternatives
  const b1 = await req("POST", "/b/demo-barber/book", { email: "a@x.test", name: "Ann", service: "skin_fade", start: `${T}T09:00` });
  assert.equal(b1.status, 201); assert.equal(b1.body.source, "online");
  const b2 = await req("POST", "/v1/bookings", { contact: { name: "Phone Pete", phone: "0400 000 000", email: "p@x.test" }, service: "skin_fade", start: `${T}T09:00`, source: "phone" }, key);
  assert.equal(b2.status, 201); assert.notEqual(b2.body.staff, b1.body.staff);
  const b3 = await req("POST", "/v1/bookings", { contact: { email: "c@x.test" }, service: "skin_fade", start: `${T}T09:15`, source: "manual" }, key);
  assert.equal(b3.status, 409); assert.ok(b3.body.alternatives.length);
  ok(`no double-booking: 2nd booking went to the other barber, 3rd refused with alternatives ${b3.body.alternatives.slice(0, 2).join(", ")}`);

  // 3. Staff skills: Alex doesn't do beard trims
  const bt = await req("POST", "/v1/bookings", { contact: { email: "d@x.test" }, service: "beard_trim", start: `${T}T13:00`, staff: "alex" }, key);
  assert.equal(bt.status, 409);
  ok("staff skills respected (Alex can't be booked for beard trims)");

  // 4. Closed days
  assert.equal((await req("GET", "/b/demo-barber/availability?date=2027-01-26&service=skin_fade")).body.length, 0);
  assert.equal((await req("GET", "/b/demo-barber/availability?date=2027-01-04&service=skin_fade")).body.length, 0);
  ok("public holidays and closed days have no slots");

  // 5. Walk-ins: first two seated now (2 barbers free), third waits; finishing a cut seats them
  const w1 = (await req("POST", "/v1/walkins", { contact: { name: "Walk 1" }, service: "skin_fade" }, key)).body;
  const w2 = (await req("POST", "/v1/walkins", { contact: { name: "Walk 2" }, service: "skin_fade" }, key)).body;
  const w3 = (await req("POST", "/v1/walkins", { contact: { name: "Walk 3" }, service: "skin_fade" }, key)).body;
  assert.ok(w1.seated && w2.seated); assert.equal(w3.seated, false); assert.equal(w3.position, 1); assert.ok(w3.estimated_start);
  ok(`walk-ins: 2 seated straight away, 3rd waiting (position 1, estimated ${w3.estimated_start.slice(11)})`);
  await req("PATCH", `/v1/bookings/${w1.booking.id}`, { status: "completed" }, key);
  let day = (await req("GET", "/v1/day?date=2027-01-05", null, key)).body;
  assert.equal(day.waiting.length, 0); assert.ok(day.bookings.some((b) => b.customer === "Walk 3" && b.status === "arrived"));
  ok("finishing a cut automatically seats the next walk-in");

  // 6. Reschedule and cancel free the slot
  const rs = await req("PATCH", `/v1/bookings/${b1.body.id}`, { start: `${T}T11:00` }, key);
  assert.equal(rs.status, 200); assert.equal(rs.body.start, `${T}T11:00`);
  av = (await req("GET", `/b/demo-barber/availability?date=${T}&service=skin_fade&staff=${b1.body.staff === "Sam" ? "sam" : "alex"}`)).body;
  assert.ok(av.some((s) => s.start === `${T}T09:00`));
  ok("reschedule moves the booking and frees the old time");

  // 7. No-show fires an event the rulebook acts on
  await req("PATCH", `/v1/bookings/${b2.body.id}`, { status: "no_show" }, key);
  const pete = (await req("GET", "/v1/contacts?email=p@x.test", null, key)).body[0];
  assert.equal(pete.state, "lost");
  ok("no-show updates the customer (rulebook: booking.no_show -> lost)");

  // 8. AI receptionist books into the same calendar, and offers real alternatives when a time is taken
  const chat = (text, email = "chat@x.test") => req("POST", "/c/demo-barber", { email, name: "Chat Cara", phone: "0400 222 333", text });
  const c1 = (await chat("Hi, do you have anything Wednesday?")).body;
  assert.match(c1.reply, /Wed/);
  const c2 = (await chat("Wednesday 2pm works. Book me in please")).body;
  assert.match(c2.reply, /You're booked: Skin fade with \w+, Wednesday 6 January at 2:00 pm/);
  await chat("Wednesday 2pm works. Book me in please", "x1@x.test");
  const c3 = (await chat("Wednesday 2pm works. Book me in please", "x2@x.test")).body;
  assert.match(c3.reply, /(taken|gone).*I can do/);
  day = (await req("GET", `/v1/day?date=${T}`, null, key)).body;
  assert.equal(day.bookings.filter((b) => b.start === `${T}T14:00` && b.status === "booked").length, 2);
  console.log(`    AI: "${c1.reply}"\n    AI: "${c2.reply}"\n    AI: "${c3.reply}"`);
  ok("AI receptionist books into the shared calendar and offers real alternatives when full");

  // 9. Day sheet shows every channel together
  const sources = [...new Set(day.bookings.map((b) => b.source))].sort();
  assert.deepEqual(sources, ["agent", "online", "phone"]);
  ok(`day sheet shows all channels together: ${sources.join(", ")} (+ walk-ins on 5 Jan)`);

  // 10. Calendar feed for staff phones
  const ics = await req("GET", "/ical/demo-barber/demo-calendar-token.ics");
  assert.equal(ics.status, 200); assert.match(ics.body, /BEGIN:VCALENDAR[\s\S]*BEGIN:VEVENT[\s\S]*Skin fade/);
  assert.equal((await req("GET", "/ical/demo-barber/wrong.ics")).status, 404);
  ok("iCal feed for Google/Apple calendars (token protected)");

  srv.close(); console.log(`\n${pass} checks passed.`);
})().catch((e) => { console.error("FAIL", e); process.exit(1); });
