// Safety switch. Default is TEST: nothing leaves the engine.
// LIVE needs BOTH: ENGINE_MODE=live and ENGINE_LIVE_CONFIRM set to the exact sentence below, plus `mode: live` in that tenant's rulebook.
const CONFIRM = "I understand real messages will be sent";
function globalMode() {
  const m = process.env.ENGINE_MODE || "test";
  if (m === "live" && process.env.ENGINE_LIVE_CONFIRM !== CONFIRM) return "test";
  return ["test", "shadow", "live"].includes(m) ? m : "test";
}
// A tenant is only live if the engine AND the tenant both say live.
function tenantMode(book) {
  const g = globalMode(), t = book?.mode || "test";
  const order = { test: 0, shadow: 1, live: 2 };
  return order[t] < order[g] ? t : g;
}
module.exports = { globalMode, tenantMode, CONFIRM };
