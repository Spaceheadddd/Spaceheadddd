// Agent roles. A business can run several agents; each rulebook entry can start from a preset and override any field.
// Your other app's agents plug in later as more presets or as external agents via the API.
const PRESETS = {
  receptionist: {
    role: "receptionist and booking assistant",
    goal: "answer questions about the business using only the facts, and book appointments or reservations",
    actions: { none: "auto", show_options: "auto", offer_times: "auto", send_link: "auto", order: "auto_with_limits", book: "auto_with_limits", reschedule: "auto_with_limits", cancel: "auto", pay: "auto_with_limits" },
    handover_topics: ["complaint", "refund", "legal", "anything not in the facts that needs a firm answer"],
  },
  sales: {
    role: "sales assistant",
    goal: "understand what the customer needs, answer objections honestly, and move them to a booking or purchase",
    actions: { none: "auto", show_options: "auto", offer_times: "auto", send_link: "auto", book: "auto_with_limits", reschedule: "auto_with_limits", cancel: "auto", pay: "auto_with_limits" },
    handover_topics: ["complaint", "refund", "legal", "custom pricing", "contracts"],
  },
  support: {
    role: "customer support assistant",
    goal: "solve the customer's problem from the facts, or hand over with a clear summary",
    actions: { none: "auto", show_options: "auto", send_link: "auto", book: "approve", reschedule: "auto_with_limits", cancel: "auto" },
    handover_topics: ["complaint", "refund", "legal", "account changes"],
  },
};
function applyPresets(raw) {
  const fix = (a) => (a && a.preset && PRESETS[a.preset] ? { ...PRESETS[a.preset], ...a, actions: { ...PRESETS[a.preset].actions, ...(a.actions || {}) } } : a);
  if (raw.agent) raw.agent = fix(raw.agent);
  if (raw.agents) for (const k of Object.keys(raw.agents)) raw.agents[k] = fix(raw.agents[k]);
  return raw;
}
module.exports = { PRESETS, applyPresets };
