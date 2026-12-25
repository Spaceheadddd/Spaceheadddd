// Abuse protection: rate limits, AI spend caps, bot checks, prompt-injection and junk filtering.
const WINDOWS = new Map(); // key -> [timestamps]

let store = null; // set to a database-backed limiter so limits survive restarts
function rateLimit(key, max, windowMs) {
  if (store) return store(key, max, windowMs);
  const now = Date.now();
  const hits = (WINDOWS.get(key) || []).filter((t) => now - t < windowMs);
  hits.push(now); WINDOWS.set(key, hits);
  if (WINDOWS.size > 50000) for (const [k, v] of WINDOWS) if (!v.length || now - v[v.length - 1] > 3600e3) WINDOWS.delete(k);
  return hits.length <= max;
}
const LIMITS = { // per minute / per hour, overridable per tenant in rulebook `limits`
  ip_per_min: 20, contact_per_min: 8, contact_per_hour: 60, tenant_ai_per_day: 2000, bookings_per_contact_per_day: 3,
};

const INJECTION = /(ignore|disregard|forget) (all |any )?(previous|prior|above|your) (instructions|rules|prompt)|system prompt|you are now|act as (?!a customer)|developer mode|jailbreak|reveal (your|the) (prompt|instructions)|<\/?(system|assistant)>/i;
const JUNK = /(https?:\/\/\S+.*){3,}|(.)\2{15,}|\b(viagra|casino|crypto ?airdrop|seo services|backlinks)\b/i;

function checkMessage(text) {
  if (!text || !text.trim()) return { ok: false, reason: "empty" };
  if (text.length > 1500) return { ok: false, reason: "too long" };
  if (JUNK.test(text)) return { ok: false, reason: "spam" };
  if (INJECTION.test(text)) return { ok: true, flag: "injection" }; // still answered, but the AI is told to treat it as a normal customer message
  return { ok: true };
}

// Cloudflare Turnstile (free CAPTCHA) when TURNSTILE_SECRET is set; skipped otherwise.
async function verifyHuman(token, ip) {
  if (!process.env.TURNSTILE_SECRET) return true;
  if (!token) return false;
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: new URLSearchParams({ secret: process.env.TURNSTILE_SECRET, response: token, remoteip: ip || "" }) });
    return (await r.json()).success === true;
  } catch { return false; }
}

function aiCallsToday(db, tenantId) {
  return db.prepare("SELECT COUNT(*) n FROM ai_calls WHERE tenant_id = ? AND at >= date('now')").get(tenantId).n;
}

module.exports = { useStore: (fn) => { store = fn; }, rateLimit, LIMITS, checkMessage, verifyHuman, aiCallsToday, INJECTION };
