// Outgoing webhooks to connected apps, signed with HMAC-SHA256 (header x-engine-signature).
const crypto = require("crypto");

function sign(secret, body) { return crypto.createHmac("sha256", secret).update(body).digest("hex"); }

async function emit(db, tenantId, type, payload) {
  const hooks = db.prepare("SELECT * FROM webhooks WHERE tenant_id = ?").all(tenantId);
  const body = JSON.stringify({ type, tenant: tenantId, at: new Date().toISOString(), data: payload });
  await Promise.all(hooks.filter((h) => { const ev = JSON.parse(h.events); return ev.includes("*") || ev.includes(type); }).map(async (h) => {
    try {
      const r = await fetch(h.url, { method: "POST", headers: { "content-type": "application/json", "x-engine-signature": sign(h.secret, body) }, body, signal: AbortSignal.timeout(5000) });
      if (r.ok) return;
    } catch {}
    // Failed: hand to the task queue, which retries with backoff for hours and keeps a record.
    if (queue) queue.add(tenantId, { type: "webhook.deliver", payload: { hook_id: h.id, body }, max_attempts: 8, delay: "30s", created_by: `event ${type}` });
  }));
}
let queue = null;
module.exports = { emit, sign, setQueue: (q) => { queue = q; } };
