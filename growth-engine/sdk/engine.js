// Tiny client for connecting any of our apps to the engine. Copy this file into the app.
//   const engine = createClient({ url: "https://engine.example", key: "ge_..." });
//   await engine.track("user.signed_up", { email: "sam@example.com", name: "Sam" });
const crypto = require("crypto");

function createClient({ url, key }) {
  const call = async (method, p, body) => {
    const r = await fetch(url.replace(/\/$/, "") + p, { method, headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: body && JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || r.statusText);
    return j;
  };
  return {
    track: (type, contact, data = {}) => call("POST", "/v1/events", { type, contact, data }),
    contacts: (query = {}) => call("GET", "/v1/contacts?" + new URLSearchParams(query)),
    contact: (id) => call("GET", `/v1/contacts/${id}`),
    subscribe: (hookUrl, events = ["*"]) => call("POST", "/v1/webhooks", { url: hookUrl, events }),
    stats: () => call("GET", "/v1/stats"),
  };
}
// Check an incoming webhook really came from the engine.
function verifyWebhook(secret, rawBody, signature) {
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  return signature && expected.length === signature.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
}
module.exports = { createClient, verifyWebhook };
