// Shared Stripe fulfillment — the single function behind POST /api/pay/webhook
// (signature verified in worker.mjs) and POST /api/pay/relay (owner's gateway,
// signature verified by lib/shipsite-relay.mjs, which passes the ALREADY
// VERIFIED event here). It must never verify Stripe-Signature or
// OWNER_RELAY_SECRET itself, and must never do a business write for a project
// that is not this one's.
//
// Fulfillment contract (owner-accounts.md "Stripe fulfillment"):
// - grants are keyed on this site's own idempotency key so the webhook and the
//   relay can never grant twice, whatever they were sent in or in what order;
// - an event whose metadata lacks shipsite_project_id / order_id / shipsite_tier_id
//   is never inferred from the last pending row — that row is looked up only as a
//   cross-check after the ids were read;
// - an event on a checkout session this site never persisted is left ungranted
//   and unrecorded (no order, no buyer, no entitlement);
// - { received: true } is answered only after the D1 writes commit;
//   fulfillment failure throws so the caller retries, never falsely acknowledged.

const CHECKOUTS = "pay_checkout_orders";

// ---------- Studio event recording (shipsite_events) ----------

/**
 * Record one Studio event outside the grant's transactional path. The rows use
 * the site's own shipsite_events schema (id, name, path, sid, props,
 * created_at); props carries the event's facts including project_id so Studio
 * can attribute them to this project.
 */
async function recordEvent(env, { name, path = "", sid = null, props = {} }) {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO shipsite_events(id, name, path, sid, props, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).bind(id, name, path, sid, JSON.stringify(props || {}), new Date().toISOString()).run();
}

// ---------- Stripe metadata and idempotent writes ----------

/** Stripe object metadata, safe on nulls and objects without metadata. */
export function meta(obj) {
  const m = obj && typeof obj === "object" ? obj.metadata : null;
  if (!m || typeof m !== "object") return {};
  const out = {};
  for (const [k, v] of Object.entries(m)) {
    if (typeof v === "string" && v) out[k] = v;
  }
  return out;
}

/** The site's own order id, read from metadata only — never invented. */
function orderIdFrom(obj) {
  return meta(obj).order_id || null;
}

/** The tier the order was placed for: the recorded one, else the session's metadata. */
function tierIdFor(order, session) {
  return (order && order.tier_id) || meta(session).shipsite_tier_id || null;
}

/**
 * Grant a tier by its own idempotency key, so a webhook and a relay carrying
 * the same effect run once: the same key INSERTs once, the second write is a
 * no-op. Returns true when this call performed the insert.
 */
async function grantOnce(env, key, { projectId, tierId, orderId, customerEmail, buyerSub }) {
  const rows = (await env.DB.prepare(
    "SELECT id FROM entitlement_grants WHERE idempotency_key = ? LIMIT 1",
  ).bind(key).all()).results || [];
  if (rows.length) return false;
  const now = nowIso();
  await env.DB.prepare(
    `INSERT INTO entitlement_grants (idempotency_key, project_id, tier_id, order_id,
       user_sub, customer_email, granted_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(key, projectId, tierId || "", orderId || "", buyerSub || null, customerEmail || null, now, now).run();
  return true;
}

function nowIso() {
  return new Date().toISOString();
}

// ---------- event → effect ----------

function eventEffect(env, event) {
  const projectId = env.SHIPSITE_PROJECT_ID;
  if (typeof projectId !== "string" || !projectId) return null; // a project id this Worker lacks is never a fulfillment
  const type = typeof event?.type === "string" ? event.type : "";
  const object = event?.data?.object;
  const sm = meta(object);
  if (sm.shipsite_project_id && sm.shipsite_project_id !== projectId) return null; // another project's order

  if (type === "checkout.session.completed") {
    const settled = ["no_payment_required", "paid"].includes(String(object?.payment_status));
    if (!settled) return null;
    return {
      kind: "grant",
      projectId,
      orderId: orderIdFrom(object),
      tierId: sm.shipsite_tier_id || null,
      customerEmail: sm.buyer_email || sm.customer_email || null,
      customerName: sm.buyer_name || sm.customer_name || null,
      customer: object?.customer_details?.email || object?.customer_email || sm.buyer_email || null,
      stripeSessionId: object?.id || "",
      livemode: Boolean(event.livemode),
      source: "checkout",
    };
  }

  if (type === "invoice.payment_succeeded") {
    if (!object?.subscription) return null; // a one-time invoice was already granted with its checkout session
    return {
      kind: "grant",
      projectId,
      orderId: orderIdFrom(object),
      tierId: sm.shipsite_tier_id || null,
      customerEmail: object?.customer_email || sm.buyer_email || null,
      customerName: sm.buyer_name || null,
      customer: object?.customer_email || sm.buyer_email || null,
      stripeSessionId: "",
      livemode: Boolean(event.livemode),
      source: "subscription",
    };
  }

  if (type === "customer.subscription.updated" || type === "customer.subscription.deleted") {
    const active = ["active", "trialing"].includes(String(object?.status));
    return {
      kind: active ? "grant" : "revoke",
      projectId,
      orderId: orderIdFrom(object),
      tierId: sm.shipsite_tier_id || null,
      customerEmail: sm.buyer_email || null,
      customerName: sm.buyer_name || null,
      customer: object?.customer_email || sm.buyer_email || null,
      stripeSessionId: "",
      livemode: Boolean(event.livemode),
      source: "subscription",
    };
  }

  return null;
}

function grantKey(effect) {
  // One key per order (or per subscription when the order id never made it onto
  // the object), shared by every event kind that carries the same effect.
  return [
    "stripe:",
    effect.kind,
    ":",
    effect.projectId,
    ":",
    effect.orderId || `sub:${effect.stripeSubscriptionId || effect.stripeSessionId || "unknown"}`,
  ].join("");
}

// ---------- the function both mounts call ----------

/**
 * Fulfill an ALREADY VERIFIED Stripe event for this project. No signature or
 * OWNER_RELAY_SECRET check belongs in here: /api/pay/webhook verifies
 * Stripe-Signature before calling it, and the relay verifies its own signature
 * in handleShipsiteRelay before calling it.
 *
 * @param {object} event a verified Stripe event object
 * @param {object} env   the Worker env (env.DB, env.SHIPSITE_PROJECT_ID)
 * @returns {Promise<{received: true}|false>} {received:true} only after the
 *   writes commit; false when the event carries nothing to fulfill (another
 *   project, unverifiable ids, nothing settled); throws on write failure so the
 *   caller answers 500 and the provider retries.
 */
export async function fulfillStripeEvent(event, env) {
  const effect = eventEffect(env, event);
  if (!effect) return false;
  const key = grantKey(effect);

  // The durable order this site persisted, read only after the ids were read
  // from metadata — never as a substitute for them.
  let order = null;
  if (effect.orderId) {
    order = await env.DB.prepare(
      `SELECT id, project_id, user_id, email, name, tier_id, price_usd, status
         FROM ${CHECKOUTS} WHERE id = ? LIMIT 1`,
    ).bind(effect.orderId).first();
    if (order && order.project_id !== effect.projectId) return false; // another project's order id
  }

  const buyer = order || {};
  const buyerEmail = buyer.email || effect.customerEmail || null;
  const buyerName = buyer.name || effect.customerName || null;
  const buyerSub = buyer.user_id || null;

  // Cross-check the metadata against what this site saved for the order; a
  // mismatch (buyer or tier) is never granted.
  if (order) {
    if (effect.tierId && order.tier_id && effect.tierId !== order.tier_id) return false;
    if (buyerEmail && effect.customer && String(buyerEmail).toLowerCase() !== String(effect.customer).toLowerCase()) return false;
  }

  // A subscription update can only be reconciled against this site's own
  // subscription records; without one there is nothing to grant or revoke here.
  if (!order && effect.kind !== "grant") return false;
  // An order this site never persisted is left ungranted and unrecorded: no
  // order, no buyer, no entitlement (owner-accounts.md "Order state rules").
  if (!order) return false;

  const tierId = tierIdFor(order, null) || effect.tierId || null;
  const price = Number(order.price_usd);
  const priceUsd = Number.isFinite(price) && price > 0 ? price : null;

  if (effect.kind === "revoke") {
    await env.DB.prepare(
      `DELETE FROM entitlement_grants WHERE idempotency_key = ?
         AND project_id = ? AND order_id = ?`,
    ).bind(key, effect.projectId, order.id).run();
    await env.DB.prepare(
      `UPDATE ${CHECKOUTS} SET status = ?, plan_expires_at = ?, updated_at = ? WHERE id = ? AND project_id = ?`,
    ).bind("cancelled", null, nowIso(), order.id, effect.projectId).run();
    return { received: true };
  }

  // One idempotent insert across /api/pay/webhook and /api/pay/relay: a second
  // event for the same order is a no-op, and every field the analytics event
  // reports comes from this site's own records.
  const granted = await grantOnce(env, key, {
    projectId: effect.projectId,
    tierId,
    orderId: order.id,
    customerEmail: buyerEmail,
    buyerSub,
  });
  if (!granted) return { received: true }; // already fulfilled by the other route or a retry

  const now = nowIso();
  const expires = new Date(Date.now() + 30 * 86400000).toISOString();
  await env.DB.prepare(
    `UPDATE ${CHECKOUTS} SET status = ?, stripe_session_id = ?, plan_expires_at = ?, updated_at = ?
      WHERE id = ? AND project_id = ?`,
  ).bind(
    "active",
    effect.stripeSessionId || (order.stripe_session_id ?? ""),
    expires,
    now,
    order.id,
    effect.projectId,
  ).run();

  // Studio records the provider order (and the same order_id digest as
  // checkout_started) so it can attribute and dedupe the effect. Never in the
  // fulfillment grant's transactional path: a Studio write must not be able to
  // fail a paid grant.
  try {
    await recordEvent(env, {
      name: "checkout_completed",
      path: "",
      sid: buyerSub || null,
      props: {
        project_id: effect.projectId,
        provider: "stripe",
        order_id_digest: order.id,
        tier_id: tierId || undefined,
        amount_usd: priceUsd || undefined,
        currency: "USD",
        livemode: effect.livemode,
        method: effect.source,
        mode: effect.source === "subscription" ? "subscription" : "one_time",
        status: "active",
        account_id: buyerSub || undefined,
        customer_email: buyerEmail || undefined,
        customer_name: buyerName || undefined,
      },
    });
  } catch {
    // recording is advisory here; the grant is already committed
  }

  return { received: true };
}
