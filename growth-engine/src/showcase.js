// Showcase run: build receptionists from real lead websites, have realistic simulated customers chat with them
// (both sides on the real AI), and write a readable transcript page.
// Usage: node src/showcase.js picks.json out.html
const fs = require("fs");
const path = require("path");
const { build } = require("./sitebuild");
const { complete } = require("./ai");

const PERSONAS = {
  physio: "Sam, 34, office worker. Lower back has been stiff for 3 weeks from sitting at a desk and a weekend of gardening. Chatty, a bit self-deprecating, jokes about being 'officially old'. Worried about cost, has Bupa extras. Wants something after work. Will book if it feels right.",
  restaurant: "Priya, tired after a long week, wants to order dinner for pickup tonight for her, her partner and a fussy 8-year-old. Partner is gluten-free. Opens with a bit of small talk about the week. Asks what's good, is open to a side or dessert. Wants it around 6:30pm.",
  dental: "Tom, 41, hasn't been to a dentist in 4 years and is a bit nervous and embarrassed about it. Uses humour to cover nerves. Has a slightly sensitive tooth. Asks about cost and health fund. Might book if reassured.",
  vet: "Lucy, owner of Biscuit, a 9-month-old cavoodle who needs desexing and is overdue for a vaccination. Loves talking about Biscuit. Asks how desexing works, cost, and whether Biscuit can do both on the same day.",
  beauty: "Mia, 27, has a wedding to go to in three weeks and wants her brows to look good in photos. Over-plucked in the 2000s and jokes about it. Unsure between tint and lamination. Asks how long it lasts.",
  hair: "Chloe, 29, wants to go from dark brown to a softer, lighter look without high maintenance. Busy, chatty, jokes about her 'lockdown hair'. Asks about balayage vs foils, time and price, and how often she'd need to come back.",
  massage: "Dave, 45, tradie (electrician), shoulders and neck are wrecked from working overhead. Blokey sense of humour, not a 'spa person'. Wants it to actually fix the tightness, asks if he can claim it on his health fund. Prefers Saturday morning.",
};
const NICHE_ARG = { physio: "physio", restaurant: "restaurant", dental: "dental clinic", vet: "vet clinic", beauty: "brow and lash beauty", hair: "hair salon", massage: "massage" };

async function run(picks, outFile) {
  process.env.ENGINE_LOCAL_NOW ||= "2027-01-05T10:00";
  const { open } = require("./db");
  const tmpDir = fs.mkdtempSync(path.join(require("os").tmpdir(), "ge-show-"));
  const db = open(":memory:");
  const results = [];
  for (const p of picks) {
    process.stdout.write(`\n[${p.niche}] ${p.name}: building from ${p.url} ... `);
    let built;
    try { built = await build(p.url, { name: p.name, niche: NICHE_ARG[p.niche], db, outDir: path.join(tmpDir, "demos") }); }
    catch (e) { console.log("failed:", e.message); results.push({ ...p, error: e.message }); continue; }
    console.log(`ok (${built.pages} pages)`);
    results.push({ ...p, slug: built.slug, facts: built.facts, found: built.found });
  }
  // Load all built demos into one engine.
  const { createApp } = require("./server");
  const app = createApp({ db, tenantsDir: tmpDir });
  for (const r of results.filter((x) => x.slug)) {
    const book = app.books[r.slug];
    r.sample_prices = !!book.catalog?.sample;
    const convo = [];
    const email = `showcase-${r.niche}@test.invalid`;
    for (let turn = 0; turn < 7; turn++) {
      const sys = `You are role-playing a real customer chatting on a business's website chat. Persona: ${PERSONAS[r.niche]}\nWrite ONLY your next message as this customer: natural, casual, 1-2 sentences, like texting. Real people make small talk and jokes, so do that naturally, especially in your first message. React to what the business said. Don't repeat yourself. When your goal is done (booked, or you've decided), write a short friendly sign-off and then [END] on its own.`;
      const msgs = [{ role: "system", content: sys }, { role: "user", content: `(Chat with ${r.name} is open.${convo.length ? "" : " Write your first message."})` },
        ...convo.map((m) => ({ role: m.who === "customer" ? "assistant" : "user", content: m.text }))];
      let say = (await complete(db, "showcase", {}, msgs, "showcase-customer")).text.trim().replace(/^["']|["']$/g, "");
      const end = say.includes("[END]"); say = say.replace("[END]", "").trim();
      if (say) convo.push({ who: "customer", text: say });
      if (end || !say) break;
      const a = await app.agent.handleMessage(r.slug, { contact: { email, name: PERSONAS[r.niche].split(",")[0] }, text: say });
      convo.push({ who: "agent", text: a.reply || `(${a.decision}: ${a.reason})`, decision: a.decision, action: a.action, options: a.options });
      process.stdout.write(".");
      if (a.decision === "handed_over") break;
    }
    r.convo = convo;
    r.outcome = convo.some((m) => m.action === "book" && m.decision === "sent") ? "Booking request taken" : convo.some((m) => m.decision === "handed_over") ? "Handed to the team" : "Questions answered, no booking";
    r.messages = db.prepare("SELECT subject, status FROM messages m JOIN contacts c ON c.id = m.contact_id WHERE c.email = ? AND m.channel = 'email'").all(email);
  }
  fs.writeFileSync(outFile.replace(/\.html$/, ".json"), JSON.stringify(results, null, 2));
  fs.writeFileSync(outFile, render(results));
  console.log(`\nWrote ${outFile}`);
}

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function render(rs) {
  const cards = rs.map((r) => r.error ? `<section><h2>${esc(r.name)}</h2><p class=meta>Could not read website: ${esc(r.error)}</p></section>` : `
  <section>
    <div class=head><div><h2>${esc(r.name)}</h2><p class=meta>${esc(r.niche)} &middot; ${esc(r.suburb || "")} &middot; built from <a href="${esc(r.url)}">${esc(r.url.replace(/^https?:\/\//, "").replace(/\/$/, ""))}</a></p></div>
    <span class="pill ${r.outcome.startsWith("Booking") ? "ok" : r.outcome.startsWith("Handed") ? "warn" : ""}">${esc(r.outcome)}</span></div>
    <p class=meta>Found on site: ${["phone", "email", "address"].filter((k) => r.found[k]).join(", ")}${r.found.hours ? `, hours` : ""}${r.found.services ? `, services` : ""}${r.found.booking ? `, online booking link` : ""}. Prices: ${r.sample_prices ? "<b>sample prices</b> (site has none listed)" : "from the website"}.</p>
    <div class=chat>${r.convo.map((m) => `<div class="msg ${m.who}"><span>${m.who === "customer" ? "Customer (simulated)" : "AI receptionist"}</span>${esc(m.text)}${m.options ? `<div class=opts>${m.options.map((o) => `<i>${esc(o)}</i>`).join("")}</div>` : ""}</div>`).join("")}</div>
    ${r.messages?.length ? `<p class=meta>Emails the engine prepared (not sent, test mode): ${r.messages.map((m) => esc(m.subject)).join("; ")}</p>` : ""}
    <details><summary>Fact sheet the AI built from the website</summary><pre>${esc(r.facts)}</pre></details>
  </section>`).join("");
  return `<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>AI receptionist showcase</title>
<style>body{margin:0;background:#f4f6f9;font:15px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1d2733}main{max-width:760px;margin:0 auto;padding:20px 14px 60px}
h1{font-size:22px;margin:8px 0 4px}h2{font-size:18px;margin:0}.intro{color:#5e6468;font-size:13px}section{background:#fff;border:1px solid #e3e7ee;border-radius:14px;padding:16px;margin:18px 0}
.head{display:flex;justify-content:space-between;gap:10px;align-items:flex-start}.meta{color:#5e6468;font-size:12.5px;margin:4px 0}.pill{font-size:12px;padding:4px 10px;border-radius:999px;background:#eee;white-space:nowrap}.pill.ok{background:#d7f0df;color:#1e6b3a}.pill.warn{background:#fff1cc;color:#8a6100}
.chat{display:flex;flex-direction:column;gap:8px;margin:12px 0}.msg{max-width:84%;padding:9px 12px;border-radius:14px;white-space:pre-wrap}.msg span{display:block;font-size:11px;opacity:.65;margin-bottom:2px}
.customer{align-self:flex-end;background:#1f5f8b;color:#fff;border-bottom-right-radius:4px}.agent{align-self:flex-start;background:#eef1f5;border-bottom-left-radius:4px}
.opts{margin-top:6px;display:flex;flex-wrap:wrap;gap:4px}.opts i{font-style:normal;font-size:12px;background:#fff;border:1px solid #c9d3df;border-radius:999px;padding:3px 8px}
pre{white-space:pre-wrap;font-size:12px;background:#f7f8fa;padding:10px;border-radius:8px}a{color:#1f5f8b}</style></head><body><main>
<h1>AI receptionist showcase: 7 Newcastle businesses</h1>
<p class=intro>Each receptionist was built automatically from the business's own public website. The customers are simulated (played by AI) - no real person or business was contacted. Test mode: nothing was sent. Where a website lists no prices, sample prices are used and the AI says so. Model: Llama 3.3 70B on Cloudflare Workers AI (free tier). Not affiliated with or endorsed by these businesses.</p>
${cards}</main></body></html>`;
}

module.exports = { run, render };
if (require.main === module) run(JSON.parse(fs.readFileSync(process.argv[2], "utf8")), process.argv[3]).catch((e) => { console.error(e); process.exit(1); });
