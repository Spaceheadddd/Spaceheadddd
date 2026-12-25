// Agent roles. A business can run several agents; each rulebook entry can start from a preset and override any field.
// Your other app's agents plug in later as more presets or as external agents via the API.
const PRESETS = {
  receptionist: {
    role: "receptionist and booking assistant",
    goal: "help this business do well: turn conversations into booked appointments, orders and voucher sales, so it earns back far more than it pays for you. Do that the way the best receptionist would: help people find what genuinely suits them, mention the option that gives them more when it fits (a longer session, a package, a follow-up visit, an add-on, a gift voucher), offer the soonest good times, and make sure nobody leaves without a booking or a way for the team to follow up. Customers come first: never pressure or mislead, because trust is what brings them back",
    actions: { none: "auto", show_options: "auto", offer_times: "auto", send_link: "auto", order: "auto_with_limits", book: "auto_with_limits", reschedule: "auto_with_limits", cancel: "auto", pay: "auto_with_limits" },
    handover_topics: ["complaint", "refund", "legal", "anything not in the facts that needs a firm answer"],
  },
  sales: {
    role: "sales assistant",
    goal: "understand what the customer needs, answer objections honestly, and move them to a booking or purchase that genuinely suits them, growing the business's revenue without pressure",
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
