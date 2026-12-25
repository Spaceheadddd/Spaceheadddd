// Email address checks before we rely on an address for confirmations:
// format, common typos ("gmial.com" -> "gmail.com"), disposable domains, and whether the domain can receive mail (MX).
const dns = require("dns").promises;

const TYPOS = { "gmial.com": "gmail.com", "gmai.com": "gmail.com", "gmail.co": "gmail.com", "gmal.com": "gmail.com", "gmail.con": "gmail.com", "gnail.com": "gmail.com",
  "hotmial.com": "hotmail.com", "hotmail.con": "hotmail.com", "hotmai.com": "hotmail.com", "outlok.com": "outlook.com", "outlook.con": "outlook.com",
  "yaho.com": "yahoo.com", "yahoo.con": "yahoo.com", "yahoo.com.a": "yahoo.com.au", "bigpond.con": "bigpond.com", "bigpond.com.a": "bigpond.com", "icloud.con": "icloud.com", "iclod.com": "icloud.com",
  "optusnet.com": "optusnet.com.au", "live.com.a": "live.com.au" };
const DISPOSABLE = /^(mailinator|guerrillamail|10minutemail|tempmail|temp-mail|yopmail|trashmail|sharklasers|getnada|dispostable|maildrop)\./i;
const FORMAT = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
const cache = new Map();

async function checkEmail(email, { mx = process.env.EMAIL_MX_CHECK !== "0" } = {}) {
  const e = String(email || "").trim().toLowerCase();
  if (!FORMAT.test(e)) return { ok: false, reason: "format", message: "That email doesn't look quite right. Could you check it?" };
  const domain = e.split("@")[1];
  if (TYPOS[domain]) return { ok: false, reason: "typo", suggestion: e.replace(/@.+$/, "@" + TYPOS[domain]), message: `Did you mean ${e.replace(/@.+$/, "@" + TYPOS[domain])}?` };
  if (DISPOSABLE.test(domain)) return { ok: false, reason: "disposable", message: "Please use an email address you'll check, so your confirmation reaches you." };
  if (/\.(invalid|test|example|localhost)$/.test(domain) || domain === "example.com") return { ok: true, reason: "test-domain" };
  if (!mx) return { ok: true };
  if (!cache.has(domain)) {
    const p = dns.resolveMx(domain).then((r) => r.length > 0).catch((err) => (["ENOTFOUND", "ENODATA"].includes(err.code) ? false : null)); // null = couldn't check
    cache.set(domain, await Promise.race([p, new Promise((r) => setTimeout(() => r(null), 3000))]));
  }
  const has = cache.get(domain);
  if (has === false) return { ok: false, reason: "no-mail-domain", message: `I can't find ${domain} accepting email. Could you double-check the address?` };
  return { ok: true, ...(has === null ? { reason: "unchecked" } : {}) };
}

module.exports = { checkEmail, TYPOS };
