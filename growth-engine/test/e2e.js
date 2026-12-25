// End-to-end test: real HTTP server, real database file, real webhooks. Run: npm test
process.env.TIME_SCALE = "0.0000001"; // 24h -> ~9ms, 180d -> ~1.6s
const assert = require("assert/strict");
const fs = require("fs"); const os = require("os"); const path = require("path"); const http = require("http");
const { serve } = require("@hono/node-server");
const { open } = require("../src/db");
const { createApp } = require("../src/server");
const { createClient, verifyWebhook } = require("../sdk/engine");
const { Rulebook } = require("../src/rules");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0; const ok = (name) => { pass++; console.log("  PASS", name); };

(async () => {
  const dbFile = path.join(os.tmpdir(), `ge-test-${Date.now()}.db`);
  const { app, engine, db } = createApp({ db: open(dbFile), adminToken: "admin-test", trustChatEmail: true });
  const server = serve({ fetch: app.fetch, port: 0 });
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;

  // A pretend "other app" that receives webhooks.
  const received = [];
  const hookSrv = http.createServer((req, res) => { let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => { received.push({ body: b, sig: req.headers["x-engine-signature"] }); res.end("ok"); }); }).listen(0);
  await new Promise((r) => hookSrv.once("listening", r));

  const post = (p, body, h = {}) => fetch(base + p, { method: "POST", headers: { "content-type": "application/json", ...h }, body: JSON.stringify(body) });

  // 1. Admin creates API keys for two tenants
  assert.equal((await post("/admin/tenants/demo-physio/keys", {})).status, 401);
  const k1 = (await (await post("/admin/tenants/demo-physio/keys", { label: "booking-app" }, { authorization: "Bearer admin-test" })).json()).key;
  const k2 = (await (await post("/admin/tenants/us/keys", { label: "lead-engine" }, { authorization: "Bearer admin-test" })).json()).key;
  assert.match(k1, /^ge_/); ok("admin creates API keys per app");

  const physio = createClient({ url: base, key: k1 });
  const us = createClient({ url: base, key: k2 });
  const hook = await physio.subscribe(`http://127.0.0.1:${hookSrv.address().port}/hook`);
  ok("connected app registers a webhook");

  // 2. Public form capture -> instant reply + business alert + nudge scheduled
  const r = await post("/f/demo-physio", { email: "Alex@Example.com", name: "Alex", consent: true, source: "qr-counter" });
  assert.equal((await r.json()).state, "captured");
  let alex = (await physio.contacts({ email: "alex@example.com" }))[0];
  let d = await physio.contact(alex.id);
  assert.equal(d.source, "qr-counter");
  assert.deepEqual(d.messages.map((m) => m.subject), ["Thanks Alex, we got your message", "New enquiry from Alex"]);
  assert.equal(d.jobs[0].template, "nudge"); assert.equal(d.jobs[0].status, "pending");
  ok("form capture: instant reply, business alert, 24h nudge scheduled");

  // 3. Alex books before the nudge -> nudge cancelled automatically
  await physio.track("booking.created", { email: "alex@example.com" }, { time: "Tuesday 10am" });
  await sleep(150); await engine.runDueJobs();
  d = await physio.contact(alex.id);
  assert.equal(d.state, "booked");
  assert.equal(d.jobs.find((j) => j.template === "nudge").status, "cancelled");
  assert.ok(d.messages.some((m) => m.subject === "You're booked in, Alex"));
  ok("booking cancels the pending nudge");

  // 4. Sam never books -> nudge sent after 24h (scaled)
  await physio.track("form.submitted", { email: "sam@example.com", name: "Sam" });
  await sleep(150); await engine.runDueJobs();
  const sam = (await physio.contacts({ email: "sam@example.com" }))[0];
  d = await physio.contact(sam.id);
  assert.equal(d.jobs[0].status, "done");
  assert.ok(d.messages.some((m) => m.subject === "Still keen to book, Sam?"));
  ok("stalled contact gets the nudge");

  // 5. Completed visit -> thank-you sent; promotional recall needs consent (Sam had none)
  await physio.track("booking.completed", { email: "sam@example.com" });
  await physio.track("booking.completed", { email: "alex@example.com" });
  await sleep(1800); await engine.runDueJobs();
  d = await physio.contact(sam.id);
  assert.ok(d.messages.some((m) => m.subject.startsWith("Thanks for visiting")));
  assert.equal(d.jobs.find((j) => j.template === "recall").status, "skipped");
  const da = await physio.contact(alex.id);
  assert.equal(da.jobs.find((j) => j.template === "recall").status, "done");
  ok("thank-you sent; promotional recall only to consenting contacts");

  // 6. Tenant isolation: our key cannot see the clinic's contacts
  assert.equal((await us.contacts()).length, 0);
  await assert.rejects(us.contact(alex.id), /not found/);
  ok("tenant isolation");

  // 7. Tenant zero outreach: follow-up cancelled when they reply
  await us.track("outreach.sent", { email: "info@shop.example" }, { business_name: "Shop" });
  await us.track("outreach.replied", { email: "info@shop.example" });
  await us.track("outreach.sent", { email: "hi@quiet.example" }, { business_name: "Quiet Cafe" });
  await sleep(600); await engine.runDueJobs();
  const ours = await us.contacts();
  const shop = await us.contact(ours.find((c) => c.email === "info@shop.example").id);
  const quiet = await us.contact(ours.find((c) => c.email === "hi@quiet.example").id);
  assert.equal(shop.jobs[0].status, "cancelled");
  assert.ok(quiet.messages.some((m) => m.subject === "Following up: quick idea for Quiet Cafe"));
  ok("tenant zero: follow-up only to businesses that didn't reply");

  // 8. Bad key, bad input
  assert.equal((await post("/v1/events", { type: "x" }, { authorization: "Bearer ge_wrong" })).status, 401);

  assert.equal((await post("/f/demo-physio", { email: "not-an-email" })).status, 400);
  ok("rejects bad keys and bad input");

  // 9. Webhooks arrived at the other app, correctly signed
  await sleep(200);
  const types = received.map((x) => JSON.parse(x.body).type);
  assert.ok(types.includes("lead.captured") && types.includes("contact.state_changed") && types.includes("message.sent"));
  assert.ok(received.every((x) => verifyWebhook(hook.secret, x.body, x.sig)));
  ok(`webhooks delivered and signed (${received.length} events)`);

  // 10. Privacy delete
  assert.equal((await (await fetch(`${base}/v1/contacts/${sam.id}`, { method: "DELETE", headers: { authorization: `Bearer ${k1}` } })).json()).deleted, 1);
  await assert.rejects(physio.contact(sam.id), /not found/);
  ok("contact deleted on request");

  // 11. Invalid rulebooks are rejected at load time
  const bad = Rulebook.safeParse({ tenant: "x", name: "X", states: ["a"], templates: {}, events: { "e": [{ send: "missing" }, { set_state: "zzz" }] } });
  assert.equal(bad.success, false); assert.equal(bad.error.issues.length, 2);
  ok("invalid rulebook rejected with clear errors");

  console.log("\nStats:", JSON.stringify(await physio.stats()));
  console.log(`\n${pass} checks passed.`);
  server.close(); hookSrv.close(); fs.rmSync(dbFile, { force: true });
  process.exit(0);
})().catch((e) => { console.error("FAIL", e); process.exit(1); });
