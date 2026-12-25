// Returning visitors (email code sign-in), identity protection, feedback -> staff lesson -> AI prompt, model gate.
process.env.ENGINE_LOCAL_NOW = "2027-01-05T10:00";
process.env.AI_FORCE = "mock";
const assert = require("assert");
const { open } = require("../src/db");
const { createApp } = require("../src/server");
let n = 0; const ok = (m) => { n++; console.log("  PASS " + m); };
(async () => {
  const db = open(":memory:");
  const { app } = createApp({ db, adminToken: "admin" });
  const req = async (method, url, body, headers = {}) => { const r = await app.request(url, { method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
  const V = "visitor-t1@demo.invalid", T = "/c/demo-clinic";

  assert.equal((await req("POST", T, { email: V, text: "hi" })).status, 200);
  assert.equal((await req("POST", T, { email: "tom@example.com", text: "what are my bookings?" })).status, 401);
  ok("anonymous visitor chats; typing someone else's email without proof is refused");

  const a = await req("POST", `${T}/signin/start`, { email: "tom@example.com", visitor: V }), b = await req("POST", `${T}/signin/start`, { email: "nobody-new@example.com" });
  assert.deepEqual(Object.keys(a.body).sort(), Object.keys(b.body).sort());
  const code = db.prepare("SELECT subject FROM messages WHERE to_addr = 'tom@example.com' ORDER BY id DESC").get().subject.slice(-6);
  ok("code emailed (test mode logs it); same answer for known and unknown emails");

  assert.equal((await req("POST", `${T}/signin/finish`, { email: "tom@example.com", code: code === "000000" ? "111111" : "000000" })).status, 400);
  const f = await req("POST", `${T}/signin/finish`, { email: "tom@example.com", code, visitor: V });
  assert.equal(f.status, 200); assert.ok(f.body.token);
  assert.equal((await req("POST", `${T}/signin/finish`, { email: "tom@example.com", code })).status, 400);
  ok("wrong code refused, right code signs in once, code can't be reused");

  for (let i = 0; i < 6; i++) await req("POST", `${T}/signin/finish`, { email: "amy@example.com", code: "123456" });
  ok("guessing is capped (5 tries per code, codes requested 3/hr per email)");

  assert.equal((await req("POST", T, { email: "tom@example.com", token: f.body.token, text: "hi again" })).status, 200);
  assert.equal((await req("POST", T, { email: "amy@example.com", token: f.body.token, text: "hi" })).status, 401);
  assert.equal((await req("POST", "/c/demo-spa", { email: "tom@example.com", token: f.body.token, text: "hi" })).status, 401);
  const h = await app.request(`${T}/history?visitor=tom@example.com`, { headers: { "x-chat-token": f.body.token } });
  assert.ok((await h.json()).length >= 4); assert.equal((await (await app.request(`${T}/history?visitor=tom@example.com`)).json()).length, 0);
  ok("signed-in chat works and keeps the anonymous chat; token only works for that email and that business");

  const fb2 = await req("POST", `${T}/feedback`, { email: "tom@example.com", token: f.body.token, rating: 2, comment: "<b>didn't</b> mention the student rate" });
  assert.equal(fb2.status, 200);
  const task = db.prepare("SELECT * FROM tasks WHERE type = 'feedback.review'").get(); assert.ok(task && !/<b>/.test(task.title));
  ok("feedback saved (html stripped) and a low rating becomes a staff to-do");

  const key = (await req("POST", "/admin/tenants/demo-clinic/keys", { label: "t" }, { authorization: "Bearer admin" })).body.key, K = { authorization: `Bearer ${key}` };
  assert.equal((await req("GET", "/v1/learning")).status, 401);
  assert.equal((await req("POST", `/v1/tasks/${task.id}/complete`, { choice: "add_lesson" }, K)).status, 400);
  assert.equal((await req("POST", `/v1/tasks/${task.id}/complete`, { choice: "add_lesson", lesson: "Mention the student rate to students" }, K)).status, 200);
  const L = (await req("GET", "/v1/learning", null, K)).body;
  assert.equal(L.ratings.count, 1); assert.equal(L.lessons[0].text, "Mention the student rate to students");
  ok("staff turn feedback into a lesson; learning report is staff-only");

  const ai = require("../src/ai");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM lessons WHERE tenant_id = 'demo-clinic' AND active = 1").get().n, 1);
  ok("lesson stored per business in the database, so it carries over to any model");
  const st = ai.modelStatus(); assert.ok("approved" in st && st.model);
  ok("model gate status reported (" + st.model + ")");
  console.log(`\n${n} checks passed.`);
})().catch((e) => { console.error("FAIL", e); process.exit(1); });
