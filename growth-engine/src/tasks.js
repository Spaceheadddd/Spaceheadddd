// Task system: one durable queue for every kind of work.
// A task has a type, a payload and an assignee:
//   engine        - run here by a registered handler (reminders, webhooks, backups, AI jobs, ...)
//   app:<name>    - claimed and done by another app (e.g. your AI staff app) through the API
//   staff         - waits for a person (approvals, call-backs) and shows on the staff screen
// Tasks retry with backoff, keep their history, can repeat on a schedule, and are idempotent per key.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

function setup(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, type TEXT NOT NULL, payload TEXT DEFAULT '{}',
      assignee TEXT DEFAULT 'engine', status TEXT DEFAULT 'queued', priority INTEGER DEFAULT 5,
      run_at INTEGER, attempts INTEGER DEFAULT 0, max_attempts INTEGER DEFAULT 5, locked_until INTEGER DEFAULT 0, locked_by TEXT,
      repeat_every TEXT, idem_key TEXT, result TEXT, last_error TEXT, created_by TEXT, title TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE UNIQUE INDEX IF NOT EXISTS tasks_idem ON tasks(tenant_id, idem_key) WHERE idem_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS tasks_due ON tasks(status, assignee, run_at);
    CREATE TABLE IF NOT EXISTS task_log (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT, at TEXT DEFAULT CURRENT_TIMESTAMP, event TEXT, detail TEXT);`);
}

const DUR = { s: 1e3, m: 60e3, h: 3600e3, d: 86400e3, w: 604800e3 };
const parseDur = (s) => { const m = /^(\d+)\s*([smhdw])$/.exec(String(s || "").trim()); return m ? Number(m[1]) * DUR[m[2]] : null; };

function createTasks(db, { workerId = "w_" + crypto.randomBytes(3).toString("hex") } = {}) {
  setup(db);
  const handlers = {};
  const log = (id, event, detail = "") => db.prepare("INSERT INTO task_log (task_id, event, detail) VALUES (?,?,?)").run(id, event, String(detail).slice(0, 2000));
  const get = (id) => { const t = db.prepare("SELECT * FROM tasks WHERE id = ?").get(id); return t && { ...t, payload: JSON.parse(t.payload || "{}"), result: t.result ? JSON.parse(t.result) : null }; };

  function add(tenantId, { type, payload = {}, assignee = "engine", run_at, delay, priority = 5, max_attempts = 5, repeat_every, idem_key, created_by = "engine", title } = {}) {
    if (!type) throw Object.assign(new Error("task type required"), { status: 400 });
    if (idem_key) { const ex = db.prepare("SELECT id FROM tasks WHERE tenant_id = ? AND idem_key = ?").get(tenantId, idem_key); if (ex) return get(ex.id); }
    const id = "task_" + crypto.randomBytes(8).toString("hex");
    const at = run_at ? new Date(run_at).getTime() : Date.now() + (parseDur(delay) || 0);
    db.prepare("INSERT INTO tasks (id, tenant_id, type, payload, assignee, run_at, priority, max_attempts, repeat_every, idem_key, created_by, title) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(id, tenantId, type, JSON.stringify(payload), assignee, at, priority, max_attempts, repeat_every || null, idem_key || null, created_by, title || null);
    log(id, "created", `${type} -> ${assignee}`);
    return get(id);
  }

  // Claim due tasks for an assignee (engine worker, or an external app polling the API).
  function claim(assignee, { tenantId, types, limit = 10, lockMs = 5 * 60e3, by = workerId } = {}) {
    const now = Date.now();
    let sql = "SELECT id FROM tasks WHERE assignee = ? AND status IN ('queued','retry') AND run_at <= ? AND locked_until < ?";
    const args = [assignee, now, now];
    if (tenantId) { sql += " AND tenant_id = ?"; args.push(tenantId); }
    if (types?.length) { sql += ` AND type IN (${types.map(() => "?").join(",")})`; args.push(...types); }
    const ids = db.prepare(sql + " ORDER BY priority, run_at LIMIT ?").all(...args, limit).map((r) => r.id);
    const out = [];
    for (const id of ids) {
      const r = db.prepare("UPDATE tasks SET status = 'running', locked_until = ?, locked_by = ?, attempts = attempts + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND locked_until < ? AND status IN ('queued','retry')").run(now + lockMs, by, id, now);
      if (r.changes) { log(id, "claimed", by); out.push(get(id)); }
    }
    return out;
  }

  function complete(id, result = {}, { by } = {}) {
    const t = get(id); if (!t) throw Object.assign(new Error("task not found"), { status: 404 });
    db.prepare("UPDATE tasks SET status = 'done', result = ?, locked_until = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(JSON.stringify(result ?? {}), id);
    log(id, "done", by || "");
    const every = parseDur(t.repeat_every);
    if (every) add(t.tenant_id, { type: t.type, payload: t.payload, assignee: t.assignee, run_at: Date.now() + every, priority: t.priority, max_attempts: t.max_attempts, repeat_every: t.repeat_every, created_by: "repeat", title: t.title });
    return get(id);
  }

  function fail(id, error, { retry = true } = {}) {
    const t = get(id); if (!t) throw Object.assign(new Error("task not found"), { status: 404 });
    const giveUp = !retry || t.attempts >= t.max_attempts;
    const backoff = Math.min(6 * 3600e3, 30e3 * 2 ** Math.max(0, t.attempts - 1));
    db.prepare("UPDATE tasks SET status = ?, last_error = ?, run_at = ?, locked_until = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .run(giveUp ? "failed" : "retry", String(error).slice(0, 1000), Date.now() + backoff, id);
    log(id, giveUp ? "failed" : "retry", error);
    if (giveUp) onFailed(t, error);
    return get(id);
  }
  let onFailed = () => {};

  function update(id, patch) {
    const allowed = ["status", "assignee", "run_at", "priority", "payload", "title"];
    const t = get(id); if (!t) throw Object.assign(new Error("task not found"), { status: 404 });
    for (const [k, v] of Object.entries(patch)) if (allowed.includes(k)) db.prepare(`UPDATE tasks SET ${k} = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(k === "payload" ? JSON.stringify(v) : k === "run_at" ? new Date(v).getTime() : v, id);
    log(id, "updated", JSON.stringify(patch).slice(0, 500));
    return get(id);
  }

  function list(tenantId, { status, assignee, type, limit = 100 } = {}) {
    let sql = "SELECT * FROM tasks WHERE tenant_id = ?"; const args = [tenantId];
    for (const [k, v] of Object.entries({ status, assignee, type })) if (v) { sql += ` AND ${k} = ?`; args.push(v); }
    return db.prepare(sql + " ORDER BY run_at DESC LIMIT ?").all(...args, Math.min(500, Number(limit) || 100)).map((t) => ({ ...t, payload: JSON.parse(t.payload || "{}"), result: t.result ? JSON.parse(t.result) : null }));
  }

  // Engine worker: run due engine tasks with their handler.
  async function runDue(limit = 20) {
    const due = claim("engine", { limit });
    for (const t of due) {
      const h = handlers[t.type];
      if (!h) { fail(t.id, `no handler for task type "${t.type}"`, { retry: false }); continue; }
      try { complete(t.id, (await h(t)) ?? {}); }
      catch (e) { fail(t.id, e.message, { retry: e.retry !== false }); }
    }
    return due.length;
  }
  function start(ms = 5000) { let busy = false; return setInterval(async () => { if (busy) return; busy = true; try { await runDue(); } catch (e) { console.error("task worker:", e.message); } finally { busy = false; } }, ms); }

  const stats = (tenantId) => db.prepare(`SELECT status, assignee, COUNT(*) n FROM tasks ${tenantId ? "WHERE tenant_id = ?" : ""} GROUP BY status, assignee`).all(...(tenantId ? [tenantId] : []));
  const history = (id) => db.prepare("SELECT at, event, detail FROM task_log WHERE task_id = ? ORDER BY id").all(id);

  return { add, claim, complete, fail, update, get, list, runDue, start, stats, history, handlers, register: (type, fn) => { handlers[type] = fn; }, onFailed: (fn) => { onFailed = fn; }, parseDur };
}

// Backups: a consistent copy of the whole database, keeping the newest N.
function backup(db, dir = process.env.BACKUP_DIR || path.join(process.cwd(), "backups"), keep = 14) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `engine-${new Date().toISOString().replace(/[:.]/g, "-")}.db`);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  const old = fs.readdirSync(dir).filter((f) => /^engine-.*\.db$/.test(f)).sort().reverse().slice(keep);
  for (const f of old) fs.unlinkSync(path.join(dir, f));
  return { file, kept: Math.min(keep, fs.readdirSync(dir).length) };
}

module.exports = { createTasks, backup, parseDur };
