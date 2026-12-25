// Simulated customers: AI (or the mock in tests) plays a customer so the sales agent can be tested end to end
// without contacting anyone. Usage: node src/simulate.js <tenant> [persona ...]
const { complete } = require("./ai");
const PERSONAS = {
  ready: "wants a booking this weekend and will book quickly",
  sceptic: "asks about price, pushes back once, then books if answered well",
  clinical: "asks a medical question about back pain, then asks to book",
  ghost: "asks one question and never replies again",
  angry: "is upset about a cancelled appointment",
};

async function simulate(db, agent, books, tenantId, personas = Object.keys(PERSONAS)) {
  const results = [];
  for (const p of personas) {
    const email = `sim-${p}-${Date.now()}@test.invalid`;
    const convo = []; let outcome = "no booking";
    for (let turn = 0; turn < 6; turn++) {
      const sys = `SIMULATED CUSTOMER persona: ${p}. You are a customer (${PERSONAS[p]}) messaging ${books[tenantId].name}. Reply with one short message as the customer, or [END] when your goal is done or you would leave. Never speak as the business.`;
      const msgs = [{ role: "system", content: sys }, { role: "user", content: `(You are the CUSTOMER, not the business. The chat window for ${books[tenantId].name} is open. Write your ${convo.length ? "next" : "first"} message as the customer.)` }, ...convo.map((m) => ({ role: m.who === "customer" ? "assistant" : "user", content: m.text }))];
      const say = (await complete(db, tenantId, books[tenantId].ai, msgs, "simulation")).text.trim();
      if (!say || say.includes("[END]")) break;
      convo.push({ who: "customer", text: say });
      const r = await agent.handleMessage(tenantId, { contact: { email, name: `Sim ${p}`, phone: "0400 000 111" }, text: say });
      convo.push({ who: "agent", text: r.reply || `(${r.decision}: ${r.reason})`, decision: r.decision, action: r.action });
      if (r.action === "book" && r.decision === "sent") outcome = "booked";
      if (r.decision === "handed_over") { outcome = outcome === "booked" ? outcome : "handed to human"; break; }
      if (r.decision === "held_for_approval") outcome = outcome === "booked" ? outcome : "waiting for approval";
    }
    results.push({ persona: p, outcome, turns: convo.length, convo });
  }
  return results;
}
module.exports = { simulate, PERSONAS };

if (require.main === module) {
  const { createApp } = require("./server");
  const [tenant = "demo-barber", ...personas] = process.argv.slice(2);
  const { db, agent, books } = createApp();
  simulate(db, agent, books, tenant, personas.length ? personas : undefined).then((rs) => {
    for (const r of rs) { console.log(`\n=== ${r.persona}: ${r.outcome}`); for (const m of r.convo) console.log(`  ${m.who === "customer" ? "Customer" : "Agent   "}: ${m.text}`); }
    console.log("\nSummary:", JSON.stringify(agent.summary(tenant), null, 1));
  });
}
