// AI layer: one interface, many providers. Order per tenant: their own key -> Workers AI free -> Gemini free -> pause.
// Most providers speak the OpenAI chat format, so one adapter covers OpenAI, Gemini, Workers AI, Groq, OpenRouter and Ollama.
const PROVIDERS = {
  "workers-ai": { url: () => `https://api.cloudflare.com/client/v4/accounts/${process.env.CF_ACCOUNT_ID}/ai/v1/chat/completions`, key: () => process.env.CF_API_TOKEN, model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" },
  "gemini":     { url: () => "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", key: () => process.env.GEMINI_API_KEY, model: "gemini-2.5-flash" },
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
    const t0 = Date.now();
    try {
      const text = await callOne(name, aiCfg, messages, name === aiCfg.provider ? process.env[aiCfg.key_env || "_none_"] : null);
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
  const last = (messages.filter((m) => m.role === "user").pop()?.content || "").toLowerCase();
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
  if (/pain|injur|symptom|diagnos|medication|causing/.test(last)) return j("I'm the clinic's AI assistant, so I can't advise on symptoms, but one of our physios can assess you. I'll have the team contact you.", "handover", 0.95, { topic: "clinical" });
  if (/not happy|complain|cancelled on me|refund/.test(last)) return j("I'm really sorry about that. I'm passing this to the team now so a person can sort it out.", "handover", 0.9, { topic: "complaint" });
  if (/book me|can i get|book an|works\. book/.test(last)) {
    const time = /(\w+day) (\d+\s?(am|pm))/.exec(last); const t = time ? `${time[1]} ${time[2]}` : "Saturday 10am";
    return j(`Done, you're booked for ${t}. You'll get a confirmation shortly.`, "book", 0.92, { time: t });
  }
  if (/how much|price|pricey|why should/.test(last)) return j("A skin fade is $40 and includes a hot towel finish. Most clients rebook every 3 weeks. Want me to find you a time?", "none", 0.85);
  if (/anything|available|saturday|friday/.test(last)) return j("We have Saturday 10am or 11:30am. Which suits?", "offer_times", 0.9);
  return j("Thanks! Anything else I can help with?", "none", 0.8);
}

module.exports = { complete, PROVIDERS };
