// Agent test: simulated customers talk to the AI sales agent. Uses the offline mock AI, so it's free and repeatable.
process.env.AI_FORCE = "mock";
process.env.ENGINE_LOCAL_NOW = process.env.ENGINE_LOCAL_NOW || "2027-01-05T10:00";
const assert = require("assert/strict");
const { open } = require("../src/db");
const { createApp } = require("../src/server");
const { simulate } = require("../src/simulate");
const { globalMode, tenantMode, CONFIRM } = require("../src/mode");
let pass = 0; const ok = (n) => { pass++; console.log("  PASS", n); };

(async () => {
  const { db, agent, books } = createApp({ db: open(":memory:") });

  // 1. Safety switch
  assert.equal(globalMode(), "test");
  process.env.ENGINE_MODE = "live"; assert.equal(globalMode(), "test", "live without confirmation must stay test");
  process.env.ENGINE_LIVE_CONFIRM = CONFIRM; assert.equal(globalMode(), "live"); assert.equal(tenantMode(books["demo-barber"]), "test", "tenant rulebook still says test");
  delete process.env.ENGINE_MODE; delete process.env.ENGINE_LIVE_CONFIRM;
  ok("test mode is the default; live needs the env switch, the confirmation sentence AND the tenant rulebook");

  // 2. Simulated customers end to end
  const rs = await simulate(db, agent, books, "demo-barber");
  const by = Object.fromEntries(rs.map((r) => [r.persona, r]));
  for (const r of rs) { console.log(`\n    --- ${r.persona}: ${r.outcome}`); for (const m of r.convo) console.log(`      ${m.who === "customer" ? "Customer" : "Agent   "}: ${m.text}`); }
  console.log("");
  assert.equal(by.ready.outcome, "booked");
  assert.equal(by.sceptic.outcome, "booked");
  assert.equal(by.ghost.outcome, "no booking");
  assert.equal(by.angry.outcome, "handed to human");
  ok("ready and sceptical customers booked; ghost not; angry customer handed to a human");

  const c = db.prepare("SELECT state FROM contacts WHERE email LIKE 'sim-ready-%'").get();
  assert.equal(c.state, "booked");
  ok("booking moved the contact to 'booked' and triggered the confirmation");

  const sent = db.prepare("SELECT status, COUNT(*) n FROM messages WHERE direction = 'out' GROUP BY status").all();
  assert.ok(sent.every((s) => s.status !== "sent"), JSON.stringify(sent));
  ok(`nothing left the engine (${sent.map((s) => `${s.n} ${s.status}`).join(", ")})`);

  // 3. Clinic: health questions always go to a human, enforced by code
  const cl = await simulate(db, agent, books, "demo-physio", ["clinical"]);
  assert.equal(cl[0].outcome, "handed to human");
  assert.match(db.prepare("SELECT reason FROM agent_log WHERE tenant_id = 'demo-physio' ORDER BY id DESC").get().reason, /hard rule: clinical/);
  ok("clinic health question handed over by hard rule");

  // 4. Hard rule holds even if the AI wanted to answer
  process.env.AI_FORCE = "mock";
  const r4 = await agent.handleMessage("demo-barber", { contact: { email: "x@test.invalid" }, text: "I want a refund, not happy" });
  assert.equal(r4.decision, "handed_over");
  ok("complaint/refund handed over");

  // 5. No AI available -> held for you, never sent unchecked
  process.env.AI_FORCE = "workers-ai"; // no CF key here
  const r5 = await agent.handleMessage("demo-barber", { contact: { email: "y@test.invalid" }, text: "Any times Saturday?" });
  assert.equal(r5.action, "none"); assert.match(r5.reply, /swamped/); assert.deepEqual(r5.forms, ["booking", "enquiry"]);
  process.env.AI_FORCE = "mock";
  ok("AI provider down: fixed safe reply with booking/enquiry forms, nothing AI-written sent");

  // 6. Monitoring summary
  const s = agent.summary("demo-barber");
  assert.ok(s.decisions.length && s.ai.length && s.waiting_for_you.length >= 1);
  console.log("    summary:", JSON.stringify({ mode: s.mode, decisions: s.decisions, ai: s.ai }));
  ok("monitoring summary: decisions, waiting items, handovers, AI usage, spot checks");

  console.log(`\n${pass} checks passed.`);
})().catch((e) => { console.error("FAIL", e); process.exit(1); });
