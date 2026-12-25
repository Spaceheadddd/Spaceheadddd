// Staff accounts and roles, sessions, audit log, idempotency keys and database-backed rate limits.
const crypto = require("crypto");

function setup(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS staff (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, email TEXT NOT NULL, name TEXT, role TEXT DEFAULT 'staff', pass_hash TEXT, active INTEGER DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE UNIQUE INDEX IF NOT EXISTS staff_email ON staff(tenant_id, email);
    CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, staff_id TEXT, tenant_id TEXT, expires INTEGER);
    CREATE TABLE IF NOT EXISTS audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT, actor TEXT, action TEXT, target TEXT, detail TEXT, ip TEXT, at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS idempotency (tenant_id TEXT, key TEXT, status INTEGER, body TEXT, at INTEGER, PRIMARY KEY (tenant_id, key));
    CREATE TABLE IF NOT EXISTS rate_windows (key TEXT PRIMARY KEY, window_start INTEGER, count INTEGER);`);
}

// Roles: owner-level settings are "manager"; day-to-day is "staff"; "readonly" can only view.
const ROLE_RANK = { readonly: 0, staff: 1, manager: 2 };
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString("hex");
  return `scrypt:${salt}:${crypto.scryptSync(pw, salt, 32).toString("hex")}`;
}
function checkPassword(pw, stored) {
  const [, salt, h] = String(stored || "").split(":"); if (!salt) return false;
  const a = Buffer.from(h, "hex"), b = crypto.scryptSync(pw, salt, 32);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function createSecurity(db) {
  setup(db);
  return {
    addStaff(tenantId, { email, name, role = "staff", password }) {
      if (!ROLE_RANK.hasOwnProperty(role)) throw Object.assign(new Error("role must be readonly, staff or manager"), { status: 400 });
      if (!password || password.length < 10) throw Object.assign(new Error("password must be at least 10 characters"), { status: 400 });
      const id = "stf_" + crypto.randomBytes(6).toString("hex");
      db.prepare("INSERT INTO staff (id, tenant_id, email, name, role, pass_hash) VALUES (?,?,?,?,?,?)").run(id, tenantId, email.toLowerCase(), name || null, role, hashPassword(password));
      return { id, email: email.toLowerCase(), name, role };
    },
    login(tenantId, email, password) {
      const s = db.prepare("SELECT * FROM staff WHERE tenant_id = ? AND email = ? AND active = 1").get(tenantId, String(email || "").toLowerCase());
      if (!s || !checkPassword(password, s.pass_hash)) return null;
      const token = "sess_" + crypto.randomBytes(24).toString("hex");
      db.prepare("INSERT INTO sessions (token_hash, staff_id, tenant_id, expires) VALUES (?,?,?,?)").run(sha(token), s.id, tenantId, Date.now() + 12 * 3600e3);
      return { token, staff: { id: s.id, name: s.name, role: s.role }, expires_in: 43200 };
    },
    session(token) {
      const r = db.prepare("SELECT s.*, f.role, f.name, f.email FROM sessions s JOIN staff f ON f.id = s.staff_id WHERE s.token_hash = ? AND f.active = 1").get(sha(token || ""));
      if (!r || r.expires < Date.now()) return null;
      return { tenant_id: r.tenant_id, staff_id: r.staff_id, role: r.role, name: r.name, email: r.email };
    },
    logout(token) { db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha(token || "")); },
    can: (role, need) => (ROLE_RANK[role] ?? -1) >= (ROLE_RANK[need] ?? 99),
    audit(tenantId, actor, action, target = "", detail = "", ip = "") {
      db.prepare("INSERT INTO audit_log (tenant_id, actor, action, target, detail, ip) VALUES (?,?,?,?,?,?)").run(tenantId, actor, action, target, String(detail).slice(0, 2000), ip);
    },
    auditList: (tenantId, limit = 200) => db.prepare("SELECT at, actor, action, target, detail FROM audit_log WHERE tenant_id = ? ORDER BY id DESC LIMIT ?").all(tenantId, limit),
    // Idempotency: the same Idempotency-Key within 24h returns the first response instead of doing the work twice.
    idemGet(tenantId, key) { const r = db.prepare("SELECT status, body, at FROM idempotency WHERE tenant_id = ? AND key = ?").get(tenantId, key); return r && Date.now() - r.at < 86400e3 ? { status: r.status, body: JSON.parse(r.body) } : null; },
    idemPut(tenantId, key, status, body) { db.prepare("INSERT OR REPLACE INTO idempotency (tenant_id, key, status, body, at) VALUES (?,?,?,?,?)").run(tenantId, key, status, JSON.stringify(body), Date.now()); },
    // Fixed-window counters in the database, so limits survive restarts and are shared between workers.
    rateLimit(key, max, windowMs) {
      const now = Date.now(), start = now - (now % windowMs);
      const r = db.prepare("SELECT window_start, count FROM rate_windows WHERE key = ?").get(key);
      if (!r || r.window_start !== start) { db.prepare("INSERT OR REPLACE INTO rate_windows (key, window_start, count) VALUES (?,?,1)").run(key, start); return true; }
      db.prepare("UPDATE rate_windows SET count = count + 1 WHERE key = ?").run(key);
      return r.count + 1 <= max;
    },
    sweep() {
      db.prepare("DELETE FROM sessions WHERE expires < ?").run(Date.now());
      db.prepare("DELETE FROM idempotency WHERE at < ?").run(Date.now() - 86400e3);
      db.prepare("DELETE FROM rate_windows WHERE window_start < ?").run(Date.now() - 2 * 86400e3);
    },
  };
}

module.exports = { createSecurity, hashPassword, checkPassword, ROLE_RANK };
