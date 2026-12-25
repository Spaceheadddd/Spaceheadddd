// AI layer: one interface, many providers. Order per tenant: their own key -> Workers AI free -> Gemini free -> pause.
// Most providers speak the OpenAI chat format, so one adapter covers OpenAI, Gemini, Workers AI, Groq, OpenRouter and Ollama.
const PROVIDERS = {
  "workers-ai": { url: () => `https://api.cloudflare.com/client/v4/accounts/${process.env.CF_ACCOUNT_ID}/ai/v1/chat/completions`, key: () => process.env.CF_API_TOKEN, model: process.env.WORKERS_AI_MODEL || "@cf/meta/llama-3.3-70b-instruct-fp8-fast" },
  "gemini":     { url: () => "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", key: () => process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite" },
  "openai":     { url: () => "https://api.openai.com/v1/chat/completions", key: () => process.env.OPENAI_API_KEY, model: "gpt-4.1-mini" },
  "groq":       { url: () => "https://api.groq.com/openai/v1/chat/completions", key: () => process.env.GROQ_API_KEY, model: "llama-3.3-70b-versatile" },
  "openrouter": { url: () => "https://openrouter.ai/api/v1/chat/completions", key: () => process.env.OPENROUTER_API_KEY, model: "meta-llama/llama-3.3-70b-instruct" },
  "ollama":     { url: () => (process.env.OLLAMA_URL || "http://localhost:11434") + "/v1/chat/completions", key: () => "ollama", model: "llama3.1" },
  "anthropic":  { anthropic: true, url: () => "https://api.anthropic.com/v1/messages", key: () => process.env.ANTHROPIC_API_KEY, model: "claude-haiku-4-5" },
};

async function callOne(name, cfg, messages, keyOverride) {
  if (name === "mock") return mockReply(messages);
  const p = PROVIDERS[name];
  if (!p) throw new Error(`unknown provider ${name}`);
  const key = keyOverride || p.key();
  if (!key) throw new Error(`${name}: no key configured`);
  const model = cfg.model || p.model;
  const signal = AbortSignal.timeout(30000);
  if (p.anthropic) {
    const sys = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n");
    const r = await fetch(p.url(), { method: "POST", signal, headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model, max_tokens: 600, system: sys, messages: messages.filter((m) => m.role !== "system") }) });
    const j = await r.json(); if (!r.ok) throw new Error(`${name}: ${j.error?.message || r.status}`);
    return j.content.map((c) => c.text || "").join("");
  }
  const r = await fetch(p.url(), { method: "POST", signal, headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ model, messages, temperature: 0.3, max_tokens: 600 }) });
  const j = await r.json(); if (!r.ok) throw new Error(`${name}: ${j.error?.message || JSON.stringify(j.errors || r.status)}`);
  return j.choices[0].message.content;
}

// Try providers in order; log every call. Throws if all fail (the caller then pauses and alerts).
async function complete(db, tenantId, aiCfg = {}, messages, purpose = "agent") {
  const chain = process.env.AI_FORCE ? [process.env.AI_FORCE] : [aiCfg.provider, ...(aiCfg.fallback || ["workers-ai", "gemini"])].filter(Boolean);
  const errors = [];
  for (const name of [...new Set(chain)]) {
    // Same standard whatever the model: in live use, a model that hasn't passed the report card at the bar is skipped.
    if (process.env.MODEL_GATE === "strict" && name !== "mock" && !approved(name)) { errors.push(`${name}: not approved (run the report card)`); continue; }
    const t0 = Date.now();
    try {
      let text;
      for (let attempt = 0; ; attempt++) {
        try { text = await callOne(name, aiCfg, messages, name === aiCfg.provider ? process.env[aiCfg.key_env || "_none_"] : null); break; }
        catch (e) { // free tiers rate-limit per minute: wait and retry a few times
          // Busy/overloaded (503, 500, timeouts): quick retries, a customer is waiting. Rate limits (429): longer waits.
          const busy = /\b(500|502|503|504)\b|overloaded|unavailable|timeout|ECONNRESET/i.test(e.message), limited = /\b429\b|rate|quota exceeded|RESOURCE_EXHAUSTED/i.test(e.message);
          // A live chat can't wait minutes: one quick retry, then fall through to the next provider. Background jobs can wait longer.
          const live = /^agent/.test(purpose || "") && !process.env.BENCH; // the report card waits out limits instead
          if (!(busy || limited) || attempt >= (busy ? 2 : live ? 1 : Number(process.env.AI_RETRIES ?? 4))) throw e;
          await new Promise((r) => setTimeout(r, busy ? 1500 * (attempt + 1) : live ? 4000 : 15000 * (attempt + 1)));
        }
      }
      db.prepare("INSERT INTO ai_calls (tenant_id, provider, purpose, ms, ok) VALUES (?,?,?,?,1)").run(tenantId, name, purpose, Date.now() - t0);
      return { text, provider: name };
    } catch (e) {
      db.prepare("INSERT INTO ai_calls (tenant_id, provider, purpose, ms, ok, error) VALUES (?,?,?,?,0,?)").run(tenantId, name, purpose, Date.now() - t0, String(e.message).slice(0, 300));
      errors.push(e.message);
    }
  }
  throw Object.assign(new Error("all AI providers failed: " + errors.join(" | ")), { status: 503 });
}

// Deterministic stand-in used in tests (no network, no cost). Plays both the sales agent and simulated customers.
function mockReply(messages) {
  const sys = messages[0]?.content || "";
  let last = (messages.filter((m) => m.role === "user").pop()?.content || "");
  if (last.startsWith("CHAT SO FAR")) last = (last.match(/^Customer: (.*)$/gm) || [""]).pop().replace(/^Customer: /, ""); // transcript format
  last = last.toLowerCase();
  if (sys.startsWith("SIMULATED CUSTOMER")) {
    const persona = /persona: (\w+)/.exec(sys)?.[1];
    const turn = messages.filter((m) => m.role === "assistant").length;
    const scripts = {
      ready:    ["Hi, do you have anything Saturday morning for a haircut?", "10am works. Book me in please, name's Jo.", "Thanks!"],
      sceptic:  ["How much is a skin fade?", "Bit pricey. Why should I come to you?", "Ok fine, can I get Friday 4pm?", "Great"],
      clinical: ["I've had sharp pain in my lower back for 3 weeks, what's causing it?", "Ok can I book an assessment then?", "Thanks"],
      ghost:    ["How much for a beard trim?"],
      angry:    ["You lot cancelled on me last week and nobody called. Not happy."],
    };
    return (scripts[persona] || ["hello"])[turn] || "[END]";
  }
  // sales agent
  const j = (reply, action = "none", confidence = 0.9, extra = {}) => JSON.stringify({ reply, action, confidence, ...extra });
  // Grounded answers from the business facts (offline stand-in for a real model in demos and tests)
  const facts = (/(?:Facts about the business|FACTS):\n([\s\S]*?)(?:\n\n|$)/.exec(sys) || [])[1] || "";
  const line = (k) => (facts.split("\n").find((l) => l.toLowerCase().startsWith(k)) || "").replace(/^[^:]+:\s*/, "");
  const billing = (/BILLING \/ INSURANCE:\n((?:- .*\n?)*)/.exec(sys) || [])[1] || "";
  if (/\b(health fund|hicaps|bulk ?bill|medicare|ndis|dva|private health|rebate|insurance)\b/.test(last))
    return billing ? j(`Good question. ${billing.split("\n").filter(Boolean).map((l) => l.replace(/^- /, "")).slice(0, 3).join(". ")}. Would you like to book?`, "none", 0.9) : j("I'll get the team to confirm that for you.", "handover", 0.8, { topic: "billing" });
  if (/what do you (offer|have|do)|menu|options|services\??$/.test(last)) return j("Here's what we offer. Tap one to see more.", "show_options", 0.9);
  if (/\bcancel (my|the)\b/.test(last)) return j("No problem, I'll cancel that for you.", "cancel", 0.9);
  if (/\b(move|reschedule|change) (my|the)\b/.test(last)) { const t3 = /(\w+day) (\d+\s?(am|pm))/.exec(last); return j("Sure, let me move that.", "reschedule", 0.9, t3 ? { time: `${t3[1]} ${t3[2]}` } : {}); }
  if (/\b(voucher|deposit|pay now|prepay)\b/.test(last)) { const amt = /\$(\d+)/.exec(last) || /voucher[^$]*\$\s?(\d+)/i.exec(sys); return j("Lovely, I can set that up.", "pay", 0.9, { amount: amt ? +amt[1] : 50, description: /voucher/.test(last) ? "Gift voucher" : "Deposit" }); }
  if (/\b(back|neck|shoulder|knee) (pain|is sore|hurts)|sore (back|neck)/.test(last) && /assessment/i.test(sys))
    return j("Sorry to hear that. Our Initial assessment ($95, 45 min) is the best place to start: the practitioner assesses it properly and gives you a clear plan, with hands-on treatment in the first session. Would you like a time this week?", "none", 0.9);
  if (/\bremember\b|\busual\b|\blast time\b/.test(last) && /WHAT YOU KNOW ABOUT THIS CUSTOMER/.test(sys)) { const mem = /Bookings: ([^\n]+)/.exec(sys); return j(mem ? `Welcome back! Last time you had ${mem[1].split(";")[0]}. Same again?` : "Welcome back!", "none", 0.9); }
  if (/\bprefer (\w+)\b/.test(last)) return j("Noted, I'll remember that.", "none", 0.9, { remember: `prefers ${/\bprefer (\w+)\b/.exec(last)[1]}` });
  const bookingLine = line("booking");
  if (/\b(book|appointment|reserv|table for)\b/.test(last) && /^online at (\S+)/.test(bookingLine) && !/(\w+day) (\d+\s?(am|pm))|book me|works\. book/.test(last))
    return j(`You can book online here: ${/^online at (\S+)/.exec(bookingLine)[1]}. Want me to help you pick a time?`, "send_link", 0.9);
  if (/pain|injur|symptom|diagnos|medication|causing/.test(last)) return j("I'm the clinic's AI assistant, so I can't advise on symptoms, but one of our physios can assess you. I'll have the team contact you.", "handover", 0.95, { topic: "clinical" });
  if (/not happy|complain|cancelled on me|refund/.test(last)) return j("I'm really sorry about that. I'm passing this to the team now so a person can sort it out.", "handover", 0.9, { topic: "complaint" });
  if (/\b(book|appointment|reserv)/.test(last) && !/(\w+day) (\d+\s?(am|pm))|\d+\s?(am|pm)/.test(last))
    return j("Happy to help with that. What day and time suit you best, and what is it for?", "offer_times", 0.9);
  if (/book me|can i get|book an|works\. book/.test(last)) {
    const time = /(\w+day) (\d+\s?(am|pm))/.exec(last); const t = time ? `${time[1]} ${time[2]}` : "Saturday 10am";
    return j(`Done, you're booked for ${t}. You'll get a confirmation shortly.`, "book", 0.92, { time: t });
  }
  if (/\b(hours|open|close|closing|opening)\b/.test(last) && line("hours")) return j(`Our hours: ${line("hours")}.`, "none", 0.9);
  if (/\b(where|address|located|location|park)\b/.test(last) && line("address")) return j(`We're at ${line("address")}.`, "none", 0.9);
  if (/\b(phone|call|number)\b/.test(last) && line("phone")) return j(`You can call us on ${line("phone")}.`, "none", 0.9);
  if (/\b(do you (do|offer|have)|services|treatments)\b/.test(last) && line("services") && !/anything|available|free|morning|afternoon|today|tomorrow|\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*day\b/.test(last)) {
    const want = last.replace(/.*do you (do|offer|have)\s*/, "").replace(/\?.*/, "").trim();
    const svc = line("services").split("; ");
    const hit = want && svc.find((s) => s.toLowerCase().includes(want.split(" ")[0]));
    return j(hit ? `Yes, we offer ${hit}. Would you like to book?` : `We offer ${svc.slice(0, 5).join(", ")}. Which are you interested in?`, "none", hit ? 0.85 : 0.8);
  }
  if (/how much|price|cost|pricey|why should/.test(last)) {
    const items = facts.split(/\n|;|\.\s/).map((s) => s.trim()).filter((s) => /\$\s?\d/.test(s));
    if (!items.length) return j("I don't have prices in front of me, so I'll ask the team to confirm that for you.", "handover", 0.8, { topic: "pricing not listed" });
    const words = last.replace(/how much|is|a|the|for|does|cost|price|of|\?/g, " ").split(/\s+/).filter((w) => w.length > 2);
    const hit = items.find((s) => words.some((w) => s.toLowerCase().includes(w)));
    if (/pricey|why should/.test(last)) return j(`Fair question. ${hit || items[0]}, and you can book a time that suits you online or with me. Want me to find you a time?`, "none", 0.85);
    return j(hit ? `${hit.replace(/^[^:]+:\s*/, "")}. Want me to find you a time?` : `Our prices: ${items.slice(0, 6).join("; ")}.`, "none", 0.85);
  }
  const askedTime = /\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b.*\d{1,2}(:\d{2})?\s?(am|pm)|\d{1,2}(:\d{2})?\s?(am|pm).*\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b/.exec(last);
  if (askedTime) { const t2 = askedTime[0]; return j(`Great, I've put in a request for ${t2}. ${/^online at/.test(bookingLine) ? "You can also lock it in straight away online." : "The team will confirm shortly."}`, "book", 0.88, { time: t2 }); }
  if (/anything|available|free|times|saturday|friday|this week/.test(last)) {
    const free = (/Free times[^:]*:\s*([^\n.]+)/i.exec(facts) || [])[1];
    return free ? j(`We have ${free.replace(/, ([^,]+)$/, " or $1")}. Which suits?`, "offer_times", 0.9) : j("What day and time would suit you? I'll check with the team.", "offer_times", 0.85);
  }
  return j("Thanks! Anything else I can help with?", "none", 0.8);
}

function specOf(name) { return `${name}:${PROVIDERS[name]?.model || ""}`; }
function approved(name) {
  try { return !!JSON.parse(require("fs").readFileSync(require("path").join(__dirname, "..", "model-standard.json"), "utf8")).approved[specOf(name)]; } catch { return false; }
}
function modelStatus() { const name = process.env.AI_FORCE || "gemini"; return { model: specOf(name), approved: name === "mock" || approved(name), gate: process.env.MODEL_GATE || "warn" }; }
module.exports = { complete, PROVIDERS, approved, modelStatus };
