// Payments: deposits, prepayment, cancellation fees, gift vouchers. Stripe Checkout when STRIPE_SECRET_KEY is set
// (test keys sk_test_... are safe), otherwise a mock payment page so the whole flow can be tested at $0.
// Stripe has no monthly fee; it charges per transaction (paid by the business).
const crypto = require("crypto");
const { newId } = require("./db");
const { tenantMode } = require("./mode");

function createPayments(db, books, engine) {
  const ins = db.prepare("INSERT INTO payments (id, tenant_id, contact_id, booking_id, amount_cents, description, status, provider, url, external_id) VALUES (?,?,?,?,?,?,?,?,?,?)");
  const base = () => process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || "http://localhost:" + (process.env.PORT || 8787);

  async function link(tenantId, { contact_id, booking_id = null, amount, description }) {
    const book = books[tenantId];
    const key = process.env.STRIPE_SECRET_KEY || "";
    const useStripe = key.startsWith("sk_test_") || (key.startsWith("sk_live_") && tenantMode(book) === "live");
    const id = newId("pay");
    if (!useStripe) {
      const url = `${base()}/pay/mock/${id}`;
      ins.run(id, tenantId, contact_id, booking_id, Math.round(amount * 100), description, "pending", "mock", url, null);
      return { id, url, provider: "mock", amount };
    }
    const body = new URLSearchParams({
      mode: "payment", success_url: `${base()}/pay/done/${id}`, cancel_url: `${base()}/pay/cancel/${id}`, client_reference_id: id,
      "line_items[0][quantity]": "1", "line_items[0][price_data][currency]": "aud", "line_items[0][price_data][unit_amount]": String(Math.round(amount * 100)),
      "line_items[0][price_data][product_data][name]": `${book.name}: ${description}`, "metadata[payment_id]": id, "metadata[tenant]": tenantId,
    });
    const r = await fetch("https://api.stripe.com/v1/checkout/sessions", { method: "POST", headers: { authorization: `Bearer ${key}` }, body });
    const j = await r.json(); if (!r.ok) throw Object.assign(new Error("payment link failed: " + (j.error?.message || r.status)), { status: 502 });
    ins.run(id, tenantId, contact_id, booking_id, Math.round(amount * 100), description, "pending", "stripe", j.url, j.id);
    return { id, url: j.url, provider: "stripe", amount };
  }

  async function markPaid(id) {
    const p = db.prepare("SELECT * FROM payments WHERE id = ?").get(id);
    if (!p || p.status === "paid") return p;
    db.prepare("UPDATE payments SET status = 'paid', paid_at = CURRENT_TIMESTAMP WHERE id = ?").run(id);
    if (p.booking_id) db.prepare("UPDATE bookings SET paid_cents = COALESCE(paid_cents,0) + ? WHERE id = ?").run(p.amount_cents, p.booking_id);
    const email = db.prepare("SELECT email FROM contacts WHERE id = ?").get(p.contact_id)?.email;
    await engine.handleEvent(p.tenant_id, { type: "payment.received", contact: { email }, data: { payment_id: id, amount: p.amount_cents / 100, description: p.description, booking_id: p.booking_id } }).catch(() => {});
    return db.prepare("SELECT * FROM payments WHERE id = ?").get(id);
  }

  // Stripe webhook signature check (header "stripe-signature", secret STRIPE_WEBHOOK_SECRET).
  function verifyStripe(raw, header) {
    const secret = process.env.STRIPE_WEBHOOK_SECRET; if (!secret || !header) return false;
    const parts = Object.fromEntries(header.split(",").map((x) => x.split("=")));
    const expected = crypto.createHmac("sha256", secret).update(`${parts.t}.${raw}`).digest("hex");
    return parts.v1 && expected.length === parts.v1.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1)) && Math.abs(Date.now() / 1000 - +parts.t) < 600;
  }

  return { link, markPaid, verifyStripe };
}
module.exports = { createPayments };
