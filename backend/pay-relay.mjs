// Payment relay: POST /api/pay/relay accepts signed, timestamped events from
// this project's own relay worker. Two properties decide every response:
//
//   1. Nothing is read or written unless the signature verifies over the exact
//      raw UTF-8 body with OWNER_RELAY_SECRET, and the timestamp is fresh.
//      Without the secret the endpoint answers 503 and touches nothing.
//   2. The signed probe "shipsite.relay.probe" never touches business data: it
//      is checked against the configured project and hostname and answered 204
//      with X-Shipsite-Relay-Host, and it is handled before any transaction
//      validation, so a probe carries no order id, customer or data.
//
// Every other event keeps the live path's rules: an id, live mode, this
// project's metadata, a durable order in this project's own database and a
// purchaser, plan, currency and amount that all match.

const RELAY_PATH = "/api/pay/relay";
const PROBE_TYPE = "shipsite.relay.probe";
const SIGNATURE_HEADER = "stripe-signature";

// A relay signature is as fresh as the platform's own webhook tolerance.
const TOLERANCE_SECONDS = 300;
// Two minutes of clock skew: a signature older than that is refused even
// inside the tolerance window.
const MAX_SKEW_SECONDS = 120;

// Stripe event ids are "evt_" plus 24 hex characters.
const EVENT_ID_RE = /^evt_[0-9a-f]{24}$/;
const ORDER_ID_RE = /^ord_[A-Za-z0-9_-]{8,64}$/;

export const relayFailures = Object.freeze({
  missing_secret: "OWNER_RELAY_SECRET is not set; the relay cannot be verified",
  bad_signature: "signature missing or not a valid HMAC-SHA256 over the raw body",
  stale_timestamp: "timestamp outside the accepted window",
  payload_invalid: "payload is not valid JSON or is missing a type",
  unknown_type: "event type is not handled",
  wrong_mode: "event is not live",
  wrong_project: "event metadata does not match this project",
  no_id: "event has no id",
  no_order: "no durable order for this event",
  binding_mismatch: "event bindings do not match the saved order",
});

// ---------- signature ----------

const utf8 = (value) => new TextEncoder().encode(value);

const timingSafeEqualBytes = (a, b) => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
};

const isHexLower = (value) => /^[0-9a-f]+$/.test(value);

/**
 * Verify a relay signature header over the exact raw body.
 * Returns { ok: true, timestamp } or { ok: false, reason } — never throws.
 */
export async function verifyRelaySignature({ secret, header, body }) {
  // `code` names the response the caller should give: a missing secret is a
  // configuration gap (503), a wrong or absent signature is a rejection.
  if (!secret) return { ok: false, code: "missing_secret", status: 503, reason: relayFailures.missing_secret };
  if (typeof header !== "string" || header.length === 0) return { ok: false, reason: relayFailures.bad_signature };

  const parts = new Map();
  for (const chunk of header.split(",")) {
    const at = chunk.indexOf("=");
    if (at < 1) continue;
    const key = chunk.slice(0, at).trim();
    const value = chunk.slice(at + 1).trim();
    if (!parts.has(key)) parts.set(key, value);
  }
  const t = parts.get("t");
  const v1 = parts.get("v1");
  // `code` is the HTTP status the handler must answer with.
  if (!t || !/^\d{1,15}$/.test(t)) return { ok: false, status: 401, reason: relayFailures.bad_signature };
  if (!v1 || !isHexLower(v1) || v1.length !== 64) return { ok: false, status: 401, reason: relayFailures.bad_signature };

  const key = await crypto.subtle.importKey("raw", utf8(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = await crypto.subtle.sign("HMAC", key, utf8(`${t}.${body}`));
  const expected = new Uint8Array(digest);
  const provided = new Uint8Array(v1.match(/.{2}/g).map((byte) => parseInt(byte, 16)));
  if (!timingSafeEqualBytes(expected, provided)) return { ok: false, status: 401, reason: relayFailures.bad_signature };

  const seconds = Number(t);
  if (!Number.isFinite(seconds)) return { ok: false, status: 401, reason: relayFailures.bad_signature };
  const skew = Math.abs(Math.floor(Date.now() / 1000) - seconds);
  if (skew > Math.min(TOLERANCE_SECONDS, MAX_SKEW_SECONDS)) return { ok: false, status: 400, reason: relayFailures.stale_timestamp };
  return { ok: true, timestamp: seconds };
}

// ---------- response helpers ----------

const response = (status, body, headers = {}) => new Response(body, { status, headers });

const relayError = (status, error, detail) =>
  response(status, JSON.stringify({ ok: false, error, ...(detail ? { detail } : {}) }), {
    "content-type": "application/json; charset=utf-8",
  });

// ---------- handler ----------

/**
 * POST /api/pay/relay
 * @param {Request} request
 * @param {{OWNER_RELAY_SECRET?: string, SHIPSITE_PROJECT_ID?: string, SHIPSITE_SITE_DOMAIN?: string, DB?: any, PAYMENT_PROVIDER?: string}} env
 */
export async function handlePayRelay(request, env) {
  if (request.method.toUpperCase() !== "POST") return relayError(405, "method_not_allowed");

  // 1. The secret first: without it nothing is verified, so nothing may run.
  const secret = typeof env?.OWNER_RELAY_SECRET === "string" && env.OWNER_RELAY_SECRET ? env.OWNER_RELAY_SECRET : null;
  if (!secret) return relayError(503, "payment_relay_not_configured", relayFailures.missing_secret);

  // 2. The raw body is what the signature covers; it is never re-serialised.
  const body = await request.text();

  // 3. Freshness and signature, always before anything else.
  const verified = await verifyRelaySignature({
    secret,
    header: request.headers.get(SIGNATURE_HEADER) ?? "",
    body,
  });
  if (!verified.ok) {
    return relayError(
      verified.status ?? 401,
      verified.reason === relayFailures.stale_timestamp ? "stale_timestamp" : "invalid_signature",
      verified.reason,
    );
  }

  // 4. The payload, only after the signature checked out.
  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    return relayError(400, "invalid_payload", relayFailures.payload_invalid);
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || typeof payload.type !== "string" || !payload.type) {
    return relayError(400, "invalid_payload", relayFailures.payload_invalid);
  }

  // 5. The signed probe: handled before transaction validation, so it needs no
  //    order id and no data, and it never reads or writes business data.
  if (payload.type === PROBE_TYPE) {
    const configuredProject = typeof env.SHIPSITE_PROJECT_ID === "string" ? env.SHIPSITE_PROJECT_ID : "";
    const configuredHost = typeof env.SHIPSITE_SITE_DOMAIN === "string" ? env.SHIPSITE_SITE_DOMAIN : "";
    const projectMatches = configuredProject !== "" && payload.project === configuredProject;
    const hostMatches = configuredHost !== "" && typeof payload.host === "string" && payload.host === configuredHost;
    if (!projectMatches || !hostMatches) {
      // 403 for either mismatch; the probe still touched nothing.
      return relayError(403, "relay_probe_rejected", projectMatches ? "host_mismatch" : "project_mismatch");
    }
    return new Response(null, { status: 204, headers: { "X-Shipsite-Relay-Host": configuredHost } });
  }

  // 6. Real events keep every live rule.
  if (typeof payload.id !== "string" || !EVENT_ID_RE.test(payload.id)) {
    return relayError(400, "invalid_payload", relayFailures.no_id);
  }
  if (payload.mode !== "live") return relayError(403, "event_not_live", relayFailures.wrong_mode);

  const object = payload.data?.object;
  if (!object || typeof object !== "object") return relayError(400, "invalid_payload", relayFailures.payload_invalid);

  const metadata = object.metadata ?? {};
  const eventProject = typeof metadata.shipsite_project_id === "string" ? metadata.shipsite_project_id : "";
  if (!eventProject || eventProject !== (env.SHIPSITE_PROJECT_ID ?? "")) {
    return relayError(403, "project_mismatch", relayFailures.wrong_project);
  }

  // 7. Fulfil once: the event id is the idempotency key, shared with the
  //    direct webhook path (same table, same key).
  const claimed = await env.DB.prepare(
    "INSERT OR IGNORE INTO payment_events(provider_event_id, processed_at) VALUES (?, ?)",
  ).bind(payload.id, new Date().toISOString()).run();
  if (!claimed?.meta?.changes) return response(200, JSON.stringify({ ok: true, deduped: true }), { "content-type": "application/json; charset=utf-8" });

  const result = await applyRelayEvent(env, payload, object);
  if (result.status !== 200) {
    return relayError(result.status, result.error, result.detail);
  }
  return response(200, JSON.stringify({ ok: true, handled: payload.type, order_id: result.orderId ?? null }), {
    "content-type": "application/json; charset=utf-8",
  });
}

// ---------- event application ----------

async function applyRelayEvent(env, payload, object) {
  const DB = env.DB;
  const provider = typeof env.PAYMENT_PROVIDER === "string" && env.PAYMENT_PROVIDER ? env.PAYMENT_PROVIDER : "stripe";
  const providerOrderId =
    typeof object.id === "string" && object.id ? object.id :
    typeof object.invoice === "string" && object.invoice ? object.invoice : null;
  const type = payload.type;

  // Renewal, cancellation and refund events identify the order through the
  // subscription or the invoice they carry; the order must already exist.
  const subscriptionId =
    typeof object.subscription === "string" && object.subscription ? object.subscription :
    (type === "customer.subscription.updated" || type === "customer.subscription.deleted") && typeof object.id === "string" ? object.id : null;

  let order = null;
  if (providerOrderId) {
    order = await DB.prepare(
      "SELECT * FROM orders WHERE provider = ? AND provider_order_id = ? AND shipsite_project_id = ?",
    ).bind(provider, providerOrderId, env.SHIPSITE_PROJECT_ID ?? "").first();
  }
  if (!order && subscriptionId) {
    order = await DB.prepare(
      "SELECT * FROM orders WHERE provider = ? AND provider_subscription_id = ? AND shipsite_project_id = ?",
    ).bind(provider, subscriptionId, env.SHIPSITE_PROJECT_ID ?? "").first();
  }
  if (!order) return { status: 404, error: "order_not_found", detail: relayFailures.no_order };

  // Every binding the order was saved with must match the event.
  const mismatch = bindingMismatch(order, object, type);
  if (mismatch) return { status: 409, error: "binding_mismatch", detail: mismatch };

  const now = new Date().toISOString();
  const periodEnd = typeof object.current_period_end === "number"
    ? new Date(object.current_period_end * 1000).toISOString()
    : order.current_period_end;

  if (type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded") {
    if (object.payment_status !== "paid") return { status: 409, error: "payment_not_settled", detail: "payment_status" };
    await DB.prepare(
      `UPDATE orders SET status = 'active', provider_customer_id = COALESCE(?, provider_customer_id),
         provider_subscription_id = COALESCE(?, provider_subscription_id),
         current_period_end = COALESCE(?, current_period_end), updated_at = ?
       WHERE id = ?`,
    ).bind(object.customer ?? null, subscriptionId ?? null, periodEnd, now, order.id).run();
    return { status: 200, orderId: order.id };
  }

  if (type === "invoice.paid") {
    // A paid renewal for this project's order: extend the entitlement.
    await DB.prepare(
      `UPDATE orders SET status = 'active', current_period_start = COALESCE(?, current_period_start),
         current_period_end = COALESCE(?, current_period_end), updated_at = ?
       WHERE id = ?`,
    ).bind(
      typeof object.period_start === "number" ? new Date(object.period_start * 1000).toISOString() : null,
      periodEnd,
      now,
      order.id,
    ).run();
    return { status: 200, orderId: order.id };
  }

  if (type === "invoice.payment_failed") {
    await DB.prepare("UPDATE orders SET status = 'past_due', updated_at = ? WHERE id = ?").bind(now, order.id).run();
    return { status: 200, orderId: order.id };
  }

  if (type === "customer.subscription.updated") {
    const status = object.status === "active" || object.status === "trialing" ? "active"
      : object.status === "canceled" || object.status === "incomplete_expired" ? "canceled" : "past_due";
    await DB.prepare(
      `UPDATE orders SET status = ?, current_period_start = COALESCE(?, current_period_start),
         current_period_end = COALESCE(?, current_period_end), cancel_at_period_end = ?, updated_at = ?
       WHERE id = ?`,
    ).bind(
      status,
      typeof object.current_period_start === "number" ? new Date(object.current_period_start * 1000).toISOString() : null,
      periodEnd,
      object.cancel_at_period_end ? 1 : 0,
      now,
      order.id,
    ).run();
    return { status: 200, orderId: order.id };
  }

  if (type === "customer.subscription.deleted") {
    await DB.prepare("UPDATE orders SET status = 'canceled', cancel_at_period_end = 0, updated_at = ? WHERE id = ?")
      .bind(now, order.id).run();
    return { status: 200, orderId: order.id };
  }

  if (type === "charge.refunded" || type === "charge.dispute.closed") {
    // Refunds are keyed by refund id so a retry of the same refund cannot
    // double-record it; the order itself is only ever set back once.
    const refundId = typeof object.refunds?.data?.[0]?.id === "string" ? object.refunds.data[0].id : null;
    const refundKey = refundId ? `refund:${refundId}` : `refund:${payload.id}`;
    const claimed = await DB.prepare(
      "INSERT OR IGNORE INTO payment_events(provider_event_id, processed_at) VALUES (?, ?)",
    ).bind(refundKey, now).run();
    if (!claimed?.meta?.changes) return { status: 200, orderId: order.id };
    await DB.prepare("UPDATE orders SET status = 'refunded', updated_at = ? WHERE id = ?").bind(now, order.id).run();
    return { status: 200, orderId: order.id };
  }

  return { status: 400, error: "unknown_event_type", detail: type };
}

function bindingMismatch(order, object, type) {
  const metadata = object.metadata ?? {};
  const project = typeof metadata.shipsite_project_id === "string" ? metadata.shipsite_project_id : "";
  if (project !== (order.shipsite_project_id ?? "")) return "project";
  const tier = typeof metadata.shipsite_tier_id === "string" ? metadata.shipsite_tier_id : "";
  if (tier && tier !== order.plan_id) return "tier";

  if (type === "charge.refunded" || type === "charge.dispute.closed") {
    const amount = typeof object.amount_refunded === "number" ? object.amount_refunded : null;
    if (amount !== null && amount < order.amount_cents) return "amount";
    return null;
  }

  const currency = typeof object.currency === "string" ? object.currency.toUpperCase() : null;
  if (currency && currency !== order.currency) return "currency";

  const amount = typeof object.amount_total === "number" ? object.amount_total
    : typeof object.amount === "number" ? object.amount
    : typeof object.subtotal === "number" ? object.subtotal : null;
  if (amount !== null && amount !== order.amount_cents) return "amount";

  const customer = typeof object.customer === "string" ? object.customer : null;
  if (customer && order.provider_customer_id && customer !== order.provider_customer_id) return "customer";
  return null;
}

