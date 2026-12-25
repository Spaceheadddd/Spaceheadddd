// AI sales agent: talks to the customer end to end, inside hard limits the AI cannot override.
const { complete } = require("./ai");
const { tenantMode } = require("./mode");

// Topics the AI may never handle itself, per niche (enforced by code, not by the prompt).
const HARD_HANDOVER = {
  clinic: /\b(pain|injur\w*|symptom\w*|diagnos\w*|medicat\w*|prescri\w*|treatment for|swelling|numb\w*|is it serious|what'?s causing)\b/i,
  all: /\b(lawyer|legal action|sue|refund|chargeback|complain\w*|not happy|disgusted|ombudsman)\b/i,
};
const BOT_QUESTION = /\b(are you (a |an )?(bot|ai|robot|real person|human))\b/i;

function systemPrompt(book, a, contact) {
  return [
    `You are the ${a.role} for ${book.name}. You are an AI assistant and must say so if asked.`,
    `Goal: ${a.goal}. Be brief (1-3 sentences), warm, plain Australian English. Never invent prices, times or policies that are not in the facts.`,
    `Facts about the business:\n${a.facts || "(none given - offer to have the team follow up)"}`,
    `Hand over to a human (action "handover") for: ${a.handover_topics.join(", ")}, and anything not covered by the facts that needs a firm answer${book.niche === "clinic" ? ", and ANY health, symptom or treatment question" : ""}.`,
    `Customer: ${contact.name || "unknown"}, state: ${contact.state}.`,
    `Reply ONLY with JSON: {"reply": string, "action": "none"|"offer_times"|"book"|"send_link"|"handover", "confidence": 0-1, "time": string (only for book), "topic": string (only for handover)}`,
  ].join("\n\n");
}

function parse(text) {
  const m = /\{[\s\S]*\}/.exec(text || "");
  try { const j = JSON.parse(m[0]); if (typeof j.reply === "string") return j; } catch {}
  return null;
}

function createAgent(db, engine, books, bookings) {
  const logMsg = db.prepare("INSERT INTO messages (tenant_id, contact_id, channel, to_addr, subject, body, status, direction) VALUES (?,?,?,?,?,?,?,?)");
  const history = db.prepare("SELECT direction, body FROM messages WHERE contact_id = ? AND channel = 'chat' ORDER BY id DESC LIMIT 20");
  const log = db.prepare("INSERT INTO agent_log (tenant_id, contact_id, inbound, reply, action, confidence, decision, reason, provider, agent) VALUES (?,?,?,?,?,?,?,?,?,?)");

  // decision: sent | held_for_approval | handed_over | blocked
  async function handleMessage(tenantId, { contact: c = {}, text, channel = "chat", agent: agentName }) {
    const book = books[tenantId];
    if (!book) throw Object.assign(new Error("unknown tenant"), { status: 404 });
    agentName = agentName || Object.keys(book.agents)[0];
    const cfg = book.agents[agentName];
    if (!cfg || !cfg.enabled) throw Object.assign(new Error(`agent "${agentName}" not enabled for this tenant`), { status: 400 });
    const { row: contact } = engine.upsertContact(tenantId, c, "chat");
    logMsg.run(tenantId, contact.id, "chat", null, null, text, "received", "in");

    const turns = history.all(contact.id).reverse();
    const finish = (decision, reply, action, confidence, reason, provider, extra = {}) => {
      const mode = tenantMode(book);
      const status = (decision === "sent" || decision === "handed_over") ? (mode === "live" ? "sent" : `${mode} (not sent)`) : decision;
      if (reply) logMsg.run(tenantId, contact.id, "chat", contact.email, null, reply, status, "out");
      log.run(tenantId, contact.id, text, reply, action, confidence, decision, reason, provider, agentName);
      return { decision, reply: decision === "sent" || decision === "handed_over" ? reply : null, action, confidence, reason, mode, contact_id: contact.id, ...extra };
    };

    // Hard limits first: no AI call needed.
    if (turns.filter((t) => t.direction === "out").length >= cfg.max_turns * 1) return finish("handed_over", "Let me get a team member to help you from here.", "handover", 1, "max turns reached", null);
    const hard = (book.niche === "clinic" && HARD_HANDOVER.clinic.test(text)) ? "clinical" : HARD_HANDOVER.all.test(text) ? "complaint/legal" : null;

    let out, provider;
    try {
      // Live calendar: give the agent real free times instead of anything typed into the facts.
      let live = cfg;
      if (book.booking && bookings) {
        const asked = bookings.dayFromText(tenantId, text);
        let slots = asked ? bookings.nextFree(tenantId, null, 1, 4, { date: asked }) : [];
        if (!slots.length) slots = bookings.nextFree(tenantId, null, 7, 6);
        const free = slots.map((s) => new Date(s.start + ":00").toLocaleString("en-AU", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).replace(/\./g, "").replace(/,/g, ""));
        const svc = Object.values(book.booking.services).map((s) => `${s.name} (${s.minutes} min${s.price ? `, $${s.price}` : ""})`).join("; ");
        live = { ...cfg, facts: `Free times${asked && slots[0]?.start.startsWith(asked) ? " that day" : " this week"}: ${free.join(", ") || "none - offer to take a booking request"}\nServices: ${svc}\n${cfg.facts}` };
      }
      const r = await complete(db, tenantId, book.ai, [{ role: "system", content: systemPrompt(book, live, contact) },
        ...turns.map((t) => ({ role: t.direction === "in" ? "user" : "assistant", content: t.body }))], "agent");
      provider = r.provider; out = parse(r.text);
    } catch (e) {
      return finish("held_for_approval", null, "none", 0, "AI unavailable: " + e.message.slice(0, 120), null);
    }
    if (!out) return finish("held_for_approval", null, "none", 0, "AI reply was not valid JSON", provider);

    if (hard) {
      const reply = out.action === "handover" ? out.reply : (hard === "clinical" ? "I'm an AI assistant so I can't advise on that, but I'll have one of our team contact you." : "I'm sorry about that. I'm passing this to a team member now.");
      await engine.handleEvent(tenantId, { type: "agent.handover", contact: { email: contact.email }, data: { topic: hard, message: text } }).catch(() => {});
      return finish("handed_over", reply, "handover", 1, `hard rule: ${hard}`, provider);
    }
    let reply = out.reply;
    if (BOT_QUESTION.test(text) && !/\bAI\b|assistant/i.test(reply)) reply = "I'm an AI assistant for " + book.name + ". " + reply;

    const action = out.action || "none";
    const level = cfg.actions[action] || (action === "none" || action === "offer_times" ? "auto" : "approve");
    if (action === "handover") {
      await engine.handleEvent(tenantId, { type: "agent.handover", contact: { email: contact.email }, data: { topic: out.topic || "other", message: text } }).catch(() => {});
      return finish("handed_over", reply, action, out.confidence, "AI chose handover", provider);
    }
    if (level === "never") return finish("blocked", reply, action, out.confidence, `action "${action}" is not allowed`, provider);
    if (level === "approve" || (level === "auto_with_limits" && (out.confidence ?? 0) < cfg.min_confidence) || (out.confidence ?? 0) < cfg.min_confidence * 0.8)
      return finish("held_for_approval", reply, action, out.confidence, `needs approval (level ${level}, confidence ${out.confidence})`, provider);

    // Code rule: never confirm a booking unless the customer actually gave a day or time.
    if (action === "book" && !/\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b|\d{1,2}(:\d{2})?\s?(am|pm)|tomorrow|today|tonight/i.test(turns.filter((t) => t.direction === "in").map((t) => t.body).join(" ")))
      return finish("held_for_approval", reply, action, out.confidence, "booking without a day/time from the customer", provider);
    if (action === "book" && book.booking && bookings) {
      // Real calendar booking. If the time is taken, offer real alternatives instead.
      const convo = turns.filter((t) => t.direction === "in").map((t) => t.body).join(" ");
      const when = bookings.parseWhen(tenantId, out.time || text) || bookings.parseWhen(tenantId, convo);
      const svcs = book.booking.services;
      const svcId = Object.keys(svcs).find((k) => new RegExp(svcs[k].name.split(" ")[0], "i").test(convo + " " + (out.service || ""))) || Object.keys(svcs)[0];
      if (!when) return finish("held_for_approval", reply, action, out.confidence, "could not work out the booking time", provider);
      try {
        const b = await bookings.create(tenantId, { contact: { email: contact.email, name: contact.name }, service: svcId, start: `${when.date}T${when.time}`, source: "agent" });
        return finish("sent", `You're booked: ${b.service} with ${b.staff}, ${new Date(b.start + ":00").toLocaleString("en-AU", { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" })}. You'll get a confirmation shortly.`, action, out.confidence, "booked in calendar", provider, { booking_id: b.id });
      } catch (e) {
        if (e.status !== 409) throw e;
        const alt = (e.alternatives || []).map((s) => s.slice(11)).join(", ");
        return finish("sent", alt ? `Sorry, that time's taken. I can do ${alt} that day. Which suits?` : "Sorry, that day is fully booked. Would another day work?", "offer_times", out.confidence, "requested time not free", provider);
      }
    }
    if (action === "book") await engine.handleEvent(tenantId, { type: "booking.created", contact: { email: contact.email }, data: { time: out.time || "", via: "agent" } });
    return finish("sent", reply, action, out.confidence, `level ${level}`, provider);
  }

  function summary(tenantId) {
    const one = (sql) => db.prepare(sql).all(tenantId);
    return {
      mode: tenantMode(books[tenantId]),
      decisions: one("SELECT decision, COUNT(*) n FROM agent_log WHERE tenant_id = ? GROUP BY decision"),
      actions: one("SELECT action, COUNT(*) n FROM agent_log WHERE tenant_id = ? GROUP BY action"),
      waiting_for_you: one("SELECT id, contact_id, inbound, reply, reason FROM agent_log WHERE tenant_id = ? AND decision = 'held_for_approval' ORDER BY id DESC LIMIT 20"),
      handovers: one("SELECT contact_id, inbound, reason FROM agent_log WHERE tenant_id = ? AND decision = 'handed_over' ORDER BY id DESC LIMIT 20"),
      ai: one("SELECT provider, COUNT(*) calls, SUM(ok) ok, ROUND(AVG(ms)) avg_ms FROM ai_calls WHERE tenant_id = ? GROUP BY provider"),
      spot_check: one("SELECT inbound, reply, action FROM agent_log WHERE tenant_id = ? AND decision = 'sent' ORDER BY RANDOM() LIMIT 3"),
    };
  }
  return { handleMessage, summary };
}
module.exports = { createAgent };
