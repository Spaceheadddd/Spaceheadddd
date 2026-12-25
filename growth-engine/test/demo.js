// Website -> receptionist test, fully offline: a fake business website is served locally, built into an agent, then chatted with.
process.env.AI_FORCE = "mock";
const assert = require("assert/strict");
const fs = require("fs"); const os = require("os"); const path = require("path"); const http = require("http");
const { serve } = require("@hono/node-server");
const { build } = require("../src/sitebuild");
const { open } = require("../src/db");
let pass = 0; const ok = (n) => { pass++; console.log("  PASS", n); };

const SITE = {
  "/": `<html><head><title>Fade Lab Barbers | Hamilton</title></head><body><nav><a href="/services">Services</a><a href="/contact">Contact us</a></nav>
        <h1>Fade Lab Barbers</h1><h2>Skin Fades</h2><h2>Beard Trims</h2><h2>Kids Cuts</h2>
        <p>Book online at <a href="https://www.fresha.com/book-now/fade-lab">Fresha</a></p></body></html>`,
  "/services": `<html><body><h2>Prices</h2><ul><li>Skin fade $45</li><li>Beard trim $25</li><li>Kids cut (under 12) $30</li></ul></body></html>`,
  "/contact": `<html><body><p>12 Beaumont Street, Hamilton NSW 2303</p><p>Phone: 02 4961 0000</p><p><a href="mailto:hello@fadelab.test">Email</a></p>
        <p>Tuesday - Friday 9am - 6pm</p><p>Saturday 8am - 2pm</p><p>Sunday - Monday Closed</p></body></html>`,
};

(async () => {
  const site = http.createServer((req, res) => { const b = SITE[req.url.split("?")[0]]; res.writeHead(b ? 200 : 404, { "content-type": "text/html" }); res.end(b || "nf"); }).listen(0);
  await new Promise((r) => site.once("listening", r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ge-demo-"));
  fs.copyFileSync(path.join(__dirname, "..", "tenants", "demo-barber.yaml"), path.join(dir, "demo-barber.yaml"));

  const r = await build(`http://127.0.0.1:${site.address().port}/`, { niche: "barber", outDir: path.join(dir, "demos") });
  assert.equal(r.slug, "demo-fade-lab-barbers");
  assert.ok(r.found.phone && r.found.email && r.found.address && r.found.hours >= 2 && r.found.prices === 3);
  assert.match(r.found.booking, /fresha/);
  ok("site read: name, phone, email, address, hours, 3 prices, Fresha booking link");

  const { createApp } = require("../src/server");
  const { app } = createApp({ db: open(":memory:"), tenantsDir: dir });
  const srv = serve({ fetch: app.fetch, port: 0 }); await new Promise((x) => srv.once("listening", x));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const ask = async (text) => (await (await fetch(`${base}/c/${r.slug}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "visitor-test1@demo.invalid", text }) })).json());

  assert.match((await (await fetch(`${base}/demo/${r.slug}`)).text()), /AI receptionist/);
  ok("demo page served at /demo/" + r.slug);

  const qa = [
    ["What are your hours?", /Tuesday - Friday 9am - 6pm/],
    ["Where are you located?", /12 Beaumont Street, Hamilton NSW 2303/],
    ["How much is a skin fade?", /\$45/],
    ["Do you do beard trims?", /Beard Trims/],
    ["Can I book an appointment?", /fresha\.com/],
    ["I want a refund, not happy", /team member|passing/],
  ];
  for (const [q, want] of qa) { const a = await ask(q); console.log(`    Q: ${q}\n    A: ${a.reply}`); assert.match(a.reply, want); }
  ok("receptionist answers from the business's own website and hands over complaints");

  srv.close(); site.close(); fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\n${pass} checks passed.`);
})().catch((e) => { console.error("FAIL", e); process.exit(1); });
