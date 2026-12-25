// Database: SQLite for development (built into Node). Same schema moves to Postgres for production.
const { DatabaseSync } = require("node:sqlite");
const crypto = require("crypto");

function open(file = process.env.DB_FILE || "engine.db") {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS tenants (id TEXT PRIMARY KEY, name TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS api_keys (hash TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, label TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS contacts (
      id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, email TEXT, phone TEXT, name TEXT,
      state TEXT DEFAULT 'new', source TEXT, consent INTEGER DEFAULT 0, unsubscribed INTEGER DEFAULT 0,
      data TEXT DEFAULT '{}', created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE UNIQUE INDEX IF NOT EXISTS contacts_email ON contacts(tenant_id, email);
    CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL, contact_id TEXT, type TEXT, data TEXT, at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL, contact_id TEXT, template TEXT,
      run_at INTEGER, cancel_if_state TEXT DEFAULT '[]', status TEXT DEFAULT 'pending', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL, contact_id TEXT, channel TEXT, to_addr TEXT, subject TEXT, body TEXT, status TEXT, at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS ai_calls (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT, provider TEXT, purpose TEXT, ms INTEGER, ok INTEGER, error TEXT, at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS agent_log (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT, contact_id TEXT, inbound TEXT, reply TEXT, action TEXT, confidence REAL, decision TEXT, reason TEXT, provider TEXT, at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS bookings (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, contact_id TEXT, service TEXT, staff TEXT, start TEXT, end TEXT, status TEXT, source TEXT, notes TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE INDEX IF NOT EXISTS bookings_day ON bookings(tenant_id, start);
    CREATE TABLE IF NOT EXISTS payments (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, contact_id TEXT, booking_id TEXT, amount_cents INTEGER, description TEXT, status TEXT, provider TEXT, url TEXT, external_id TEXT, paid_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, contact_id TEXT, mode TEXT, items TEXT, subtotal_cents INTEGER, fee_cents INTEGER, total_cents INTEGER, ready_at TEXT, address TEXT, status TEXT, paid_cents INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS webhooks (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL, url TEXT, secret TEXT, events TEXT DEFAULT '["*"]');
  `);
  try { db.exec("ALTER TABLE messages ADD COLUMN direction TEXT DEFAULT 'out'"); } catch {}
  try { db.exec("ALTER TABLE agent_log ADD COLUMN agent TEXT"); } catch {}
  for (const col of ["manage_token TEXT", "paid_cents INTEGER DEFAULT 0", "late_cancel INTEGER DEFAULT 0", "options TEXT"]) { try { db.exec(`ALTER TABLE bookings ADD COLUMN ${col}`); } catch {} }
  return db;
}

const hash = (k) => crypto.createHash("sha256").update(k).digest("hex");
const newId = (p) => p + "_" + crypto.randomBytes(8).toString("hex");

module.exports = { open, hash, newId };
