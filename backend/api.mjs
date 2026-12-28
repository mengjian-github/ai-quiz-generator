import { handlePayRelay, verifyRelaySignature } from "./pay-relay.mjs"
import { fulfillStripeEvent } from "./pay-fulfill.mjs"
import { settleTrialTask, accountHasTrialHit } from "./trial-task.mjs"

// AI Quiz Generator — Worker API (backend contract: .shipsite/plan/backend-contract.md).
// All routes are same-origin JSON; D1 bound as DB. No platform layer, no
// third-party runtime: the Worker owns sign-in, payments, AI queue and contact.
const SESSION_COOKIE = "aq_session";
const OAUTH_STATE_COOKIE = "aq_oauth_state";
const SESSION_TTL_DAYS = 30;
// Platform session cookies (lib/shipsite-auth.mjs): the signed-in visitor.
const SHIPSESSION_COOKIE = "shipsite_session";
const SHIPSESSION_HINT_COOKIE = "shipsite_session_hint";

// ---------- small helpers ----------

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });

const fail = (code, status, extra = {}) => json({ error: code, ...extra }, status);

const redirect = (location, status = 302) =>
  new Response(null, { status, headers: { location, "cache-control": "no-store" } });

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const randomId = () => crypto.randomUUID();
const nowIso = () => new Date().toISOString();

async function hmacHexAsync(keyText, message) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(keyText), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function parseCookies(request) {
  const out = {};
  const raw = request.headers.get("cookie") ?? "";
  for (const part of raw.split(";")) {
    const at = part.indexOf("=");
    if (at > 0) out[part.slice(0, at).trim()] = part.slice(at + 1).trim();
  }
  return out;
}

function cookieHeader(name, value, maxAgeSeconds, extra = "") {
  const base = `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
  return extra ? `${base}; ${extra}` : base;
}

// ---------- first-party event rows ----------

// The build a page view was rendered from. Same shape the measurement kit validates
// (lib/shipsite-events.ts): ver_ plus 1-124 letters, digits, underscore, dot or dash.
const EVENT_VERSION_RE = /^ver_[a-zA-Z0-9_.-]{1,124}$/;
const EVENT_NAME_RE = /^[a-z0-9][a-z0-9_.-]{0,39}$/i;
const EVENT_SID_RE = /^[0-9a-f]{16}$/;
// Measurement the server alone may write (backend/trial-task.mjs, pay paths).
const SERVER_ONLY_EVENTS = new Set([
  "trial_task", "checkout_started", "checkout_completed", "purchase", "refund",
  "paid_task", "checkout_expired", "payment_failed", "checkout_error",
]);

// The props the measurement kit sends (lib/shipsite-events.ts, lib/shipsite-funnel.js)
// and this site's own calls. Everything else, free text included, is dropped before a row
// is written, and a string value never carries a URL, a query or a title.
const EVENT_PROPS = new Set([
  "site_version_id", "probe", "entrance",
  "attempt_id", "ref", "retry", "sample", "sample_code", "demo", "source", "referrer",
  "offer_id", "variant", "moment", "plan_id", "tier_id", "period", "amount_usd", "currency",
  "order_id_digest", "provider", "method", "mode", "livemode", "status", "error_code", "reason",
  "format", "count", "result_count", "question_count", "quiz_type", "kind", "type", "state", "step",
  "language", "file_kind", "file_count", "size_bucket", "bucket", "tool", "tool_id",
]);
const EVENT_PROP_PATTERNS = [/^utm_(?:source|medium|campaign|content)$/];
// An anonymous count keeps only what is measured about the build and the probe: no session id,
// no join ids, no attribution, no checkout references, nothing the visitor typed.
const EVENT_ANONYMOUS_PROPS = new Set(["site_version_id", "probe", "entrance"]);

const eventMarked = (value) =>
  value === 1 || value === true || (typeof value === "string" && /^(?:1|true)$/i.test(value.trim()));

// Only the page's own path is stored: a pathname, never a query string, a fragment or a full URL.
function eventPath(value) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) return "";
  const clean = value.split(/[?#]/)[0].slice(0, 256);
  return clean.includes("\\") ? "" : clean;
}

function eventProps(src, name, linked) {
  const out = {};
  for (const [field, value] of Object.entries(src)) {
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(field)) continue;
    if (!EVENT_PROPS.has(field) && !EVENT_PROP_PATTERNS.some((re) => re.test(field))) continue;
    if (!linked && !EVENT_ANONYMOUS_PROPS.has(field)) continue;
    if (field === "site_version_id") {
      // The page's own build id, validated; never inferred from anything else.
      if (typeof value === "string" && EVENT_VERSION_RE.test(value)) out.site_version_id = value;
    } else if (field === "entrance") {
      if (name === "page_view" && value === true) out.entrance = true;
    } else if (field === "probe") {
      if (eventMarked(value)) out.probe = 1;
    } else if (typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) {
      out[field] = value;
    } else if (typeof value === "string" && value.length > 0 && value.length <= 120 && !/[\s?#]|:\/\//.test(value)) {
      out[field] = value;
    }
  }
  return out;
}

// ---------- rate limiting (rate_limits fixed window, cleaned by expiry) ----------

async function rateLimit(env, key, limit, windowMs) {
  const windowStart = Math.floor(Date.now() / windowMs) * windowMs;
  const keyHash = await sha256Hex(key);
  await env.DB.prepare(
    `INSERT INTO rate_limits(key_hash, window_start, count, expires_at) VALUES (?, ?, 1, ?)
     ON CONFLICT(key_hash, window_start) DO UPDATE SET count = count + 1`,
  ).bind(keyHash, windowStart, windowStart + windowMs * 2).run();
  const row = await env.DB.prepare(
    "SELECT count FROM rate_limits WHERE key_hash = ? AND window_start = ?",
  ).bind(keyHash, windowStart).first();
  return (row?.count ?? 0) > limit;
}

const clientIp = (request) =>
  request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";

// ---------- sessions ----------

async function userForRequest(env, request) {
  const token = parseCookies(request)[SESSION_COOKIE];
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.name, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`,
  ).bind(tokenHash, nowIso()).first();
  if (!row) return null;
  return { id: row.id, email: row.email, name: row.name, sessionExpiresAt: row.expires_at };
}

async function createSession(env, userId) {
  const token = crypto.randomUUID() + "." + crypto.randomUUID();
  const expires = new Date(Date.now() + SESSION_TTL_DAYS * 86400000).toISOString();
  await env.DB.prepare("INSERT INTO sessions(token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
    .bind(await sha256Hex(token), userId, expires, nowIso()).run();
  return { token, expires };
}

// ---------- entitlement ----------

// ---------- platform session (shipsite_sessions, written by handleShipsiteAuth) ----------

const acceptsHtml = (request) =>
  (request.headers.get("accept") ?? "").includes("text/html");

// One unexpired shipsite_sessions row for the shipsite_session cookie token:
// token_hash is the token's SHA-256 hex. Returns null for no cookie, no row
// or an expired row — /api/auth/me answers 401 then.
async function identityForRequest(env, request) {
  const token = parseCookies(request)[SHIPSESSION_COOKIE];
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT user_sub, user_email, user_name, user_picture FROM shipsite_sessions
     WHERE token_hash = ? AND expires_at > ? LIMIT 1`,
  ).bind(tokenHash, nowIso()).first();
  if (!row || !row.user_sub) return null;
  return row;
}

// The visitor's plan: a paid tier while this project holds an active
// entitlement grant for them, free otherwise.
async function planForSub(env, userSub) {
  // Orders are the one entitlement store this Worker writes, so the plan is
  // read from them, joined through the account behind this shipsite session
  // (users.google_sub). An unreadable store answers free, never an error.
  try {
    const row = await env.DB.prepare(
      `SELECT o.plan_id FROM users u
       JOIN orders o ON o.user_id = u.id AND o.status = 'active' AND o.current_period_end > ?
       WHERE u.google_sub = ?
       ORDER BY o.current_period_end DESC LIMIT 1`,
    ).bind(nowIso(), userSub).first();
    if (!row || !row.plan_id) return { tier: "free", subscription: false };
    return { tier: String(row.plan_id), subscription: true };
  } catch {
    return { tier: "free", subscription: false };
  }
}

async function activeOrders(env, userId) {
  const { results } = await env.DB.prepare(
    `SELECT o.*, p.ai_limit, p.max_input_words, p.priority AS plan_priority, p.billing_period
     FROM orders o JOIN plans p ON p.id = o.plan_id
     WHERE o.user_id = ? AND o.status = 'active' AND o.current_period_end > ?
     ORDER BY p.priority DESC, o.current_period_end DESC`,
  ).bind(userId, nowIso()).all();
  return results ?? [];
}

// Public free-plan snapshot: guests and accounts without an active order see
// only the free plan and its public limits — no buyer identity and no private
// grants (post-launch ver_8eda4108 fix). Limits come from the plans table so
// the snapshot matches what pricing promises.
async function freePlanSnapshot(env) {
  try {
    const row = await env.DB.prepare(
      `SELECT ai_limit, max_input_words, priority FROM plans WHERE id = 'free' LIMIT 1`,
    ).first();
    const limit = row ? Number(row.ai_limit) || 0 : 0;
    return {
      tier: "free",
      billing_period: "none",
      ai_limit: limit,
      ai_used: 0,
      ai_remaining: limit,
      reset_at: null,
      max_input_words: row ? Number(row.max_input_words) || 0 : 0,
      priority: Boolean(row && row.priority),
    };
  } catch {
    return { tier: "free", billing_period: "none", ai_limit: 0, ai_used: 0, ai_remaining: 0, reset_at: null, max_input_words: 0, priority: false };
  }
}

async function usageForPeriod(env, userId, jobId) {
  // Successful jobs + queued/running jobs still hold their quota slot until
  // they settle; failed jobs release it (quota_counted set to 0 on failure).
  const periodStart = new Date(Date.now() - (Date.now() % (30 * 86400000))).toISOString();
  const row = await env.DB.prepare(
    `SELECT
       (SELECT COALESCE(SUM(success_count), 0) FROM usage_counters WHERE account_id = ? AND route = 'ai' AND period_start >= ?) AS successes,
       (SELECT COUNT(*) FROM ai_jobs WHERE account_id = ? AND quota_counted = 1 AND status IN ('queued', 'running')) AS in_flight`,
  ).bind(userId, periodStart, userId).first();
  return { periodStart, used: (row?.successes ?? 0) + (row?.in_flight ?? 0) };
}

const oauthReady = (env) => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
const payKey = (env) => env.PAYMENT_SECRET_KEY || env.PAYMENT_TEST_SECRET_KEY || null;
const payConnected = (env) => Boolean(payKey(env));

// Resolves the plan's live provider price id from PAYMENT_PRICE_IDS, a JSON
// var: {"pro":"price_…","pro-annual":"price_…",…} or the same per period
// ({"pro":{"month":"price_…","year":"price_…"}}). Checkout never falls back to
// price_data: a missing id for an amount/period the pricing contract sells is
// a setup gap, answered with missing_price, not an ad-hoc price.
function resolvePriceId(env, plan) {
  let ids = {};
  try { ids = JSON.parse(typeof env.PAYMENT_PRICE_IDS === "string" && env.PAYMENT_PRICE_IDS.trim() ? env.PAYMENT_PRICE_IDS : "{}"); } catch { ids = {}; }
  const entry = ids?.[plan.id];
  if (typeof entry === "string" && /^price_/.test(entry)) return entry;
  if (entry && typeof entry === "object" && /^price_/.test(String(entry[plan.billing_period] ?? ""))) return entry[plan.billing_period];
  return null;
}

// The first-period intro (plans.intro_price_cents) is made the platform's own
// way: a Stripe coupon applied at checkout, restricted to a customer's first
// transaction, so a returning buyer never sees it again. Coupon ids come from
// PAYMENT_INTRO_COUPONS ({"pro":"coupon_…"}); a plan with no coupon id keeps
// its full price.
async function introCouponFor(env, plan, userId) {
  if (!plan.intro_price_cents || plan.intro_price_cents <= 0) return { state: "regular" };
  let coupons = {};
  try { coupons = JSON.parse(typeof env.PAYMENT_INTRO_COUPONS === "string" && env.PAYMENT_INTRO_COUPONS.trim() ? env.PAYMENT_INTRO_COUPONS : "{}"); } catch { coupons = {}; }
  const coupon = coupons?.[plan.id];
  // A plan whose intro offer has no coupon id configured can never be honoured:
  // checking it out would silently charge the regular price, so refuse instead.
  if (!coupon || typeof coupon !== "string") return { state: "unverified" };
  // First-time only: a buyer with any prior order has already used the intro.
  // If the purchase history cannot be read, first-time status is unverified and
  // the intro must not be applied — and the regular price must not be charged
  // on an unverified intro either, so the whole checkout is refused (fail
  // closed, 503) until the history is readable again.
  let prior;
  try {
    prior = await env.DB.prepare("SELECT 1 FROM orders WHERE user_id = ? LIMIT 1").bind(userId).first();
  } catch {
    return { state: "unverified" };
  }
  if (prior) return { state: "regular" };
  return { state: "intro", coupon };
}

// One call site for provider requests, so an offline harness can inject a mock
// provider (capture requests, no network) while the Worker keeps calling the
// real API. Tests set __payProvider; production never does.
async function stripe(env, path, params, method = "POST") {
  const body = new URLSearchParams(params);
  if (typeof env.__payProvider === "function") return env.__payProvider(path, body);
  const query = method === "GET" && String(body) ? `?${body}` : "";
  const response = await fetch(`https://api.stripe.com/v1/${path}${query}`, {
    method,
    headers: {
      authorization: `Bearer ${payKey(env)}`,
      ...(method === "POST" ? { "content-type": "application/x-www-form-urlencoded" } : {}),
    },
    ...(method === "POST" ? { body } : {}),
  });
  const data = await response.json();
  return { ok: response.ok, data };
}

// ---------- signed OAuth state (HMAC, single use via rate_limits table) ----------

async function signState(env, nonce) {
  return `${nonce}.${await hmacHexAsync(env.GOOGLE_CLIENT_SECRET ?? "state-key", nonce)}`;
}

async function issueState(env) {
  const nonce = randomId();
  const signed = await signState(env, nonce);
  // single-use record, 10 minutes
  const windowStart = Date.now();
  await env.DB.prepare(
    `INSERT INTO rate_limits(key_hash, window_start, count, expires_at) VALUES (?, ?, 0, ?)
     ON CONFLICT(key_hash, window_start) DO NOTHING`,
  ).bind("state:" + (await sha256Hex(nonce)), windowStart, windowStart + 600000).run();
  return signed;
}

async function consumeState(env, state) {
  if (!state || !state.includes(".")) return false;
  const at = state.lastIndexOf(".");
  const nonce = state.slice(0, at);
  const sig = state.slice(at + 1);
  const expected = await hmacHexAsync(env.GOOGLE_CLIENT_SECRET ?? "state-key", nonce);
  if (sig !== expected) return false;
  const keyHash = "state:" + (await sha256Hex(nonce));
  const row = await env.DB.prepare(
    `SELECT window_start FROM rate_limits WHERE key_hash = ? AND expires_at > ? LIMIT 1`,
  ).bind(keyHash, Date.now()).first();
  if (!row) return false;
  await env.DB.prepare("DELETE FROM rate_limits WHERE key_hash = ?").bind(keyHash).run();
  return true;
}

const safeReturnPath = (value) => {
  const path = typeof value === "string" && value.startsWith("/") && !value.startsWith("//") ? value : "/";
  return path.length > 256 ? "/" : path;
};

const sameOrigin = (request) => new URL(request.url).origin;

// ---------- routing ----------

export async function handleApi(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const method = request.method.toUpperCase();

  try {
    // ----- auth config -----
    if (method === "GET" && path === "/api/auth/config") {
      if (await rateLimit(env, "authconfig:" + clientIp(request), 60, 60000)) return fail("rate_limited", 429);
      return json({ sign_in_ready: oauthReady(env) });
    }

    // ----- Google OAuth start -----
    if (method === "GET" && path === "/api/auth/google/start") {
      if (await rateLimit(env, "gstart:" + clientIp(request), 10, 60000)) return fail("rate_limited", 429);
      const next = safeReturnPath(url.searchParams.get("next"));
      if (!oauthReady(env)) {
        const target = `${sameOrigin(request)}/?sign_in=google_auth_not_configured`;
        if ((request.headers.get("accept") ?? "").includes("text/html")) return redirect(target);
        return json({ error: "google_auth_not_configured", redirect: "/?sign_in=google_auth_not_configured" }, 409);
      }
      const state = await issueState(env);
      const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      authUrl.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
      authUrl.searchParams.set("redirect_uri", `${sameOrigin(request)}/api/auth/google/callback`);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("scope", "openid email profile");
      authUrl.searchParams.set("state", state);
      authUrl.searchParams.set("prompt", "select_account");
      const target = authUrl.toString();
      const nextCookie = cookieHeader("aq_oauth_next", encodeURIComponent(next), 600);
      if ((request.headers.get("accept") ?? "").includes("text/html")) {
        return redirect(target, 302, { "set-cookie": nextCookie });
      }
      return json({ redirect: target }, 307, { location: target, "set-cookie": nextCookie });
    }

    // ----- Google OAuth callback -----
    if (method === "GET" && path === "/api/auth/google/callback") {
      if (await rateLimit(env, "gcb:" + clientIp(request), 10, 60000)) return fail("rate_limited", 429);
      const origin = sameOrigin(request);
      if (!oauthReady(env)) return redirect(`${origin}/?sign_in=google_auth_not_configured`);
      const code = url.searchParams.get("code");
      const state = url.searchParams.get("state");
      if (!code || !state || !(await consumeState(env, state))) {
        if ((request.headers.get("accept") ?? "").includes("text/html")) return redirect(`${origin}/?sign_in=invalid_state`);
        return fail("invalid_state", 400);
      }
      const exchange = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: env.GOOGLE_CLIENT_ID,
          client_secret: env.GOOGLE_CLIENT_SECRET,
          redirect_uri: `${origin}/api/auth/google/callback`,
          grant_type: "authorization_code",
        }),
      });
      const tokens = await exchange.json().catch(() => ({}));
      if (!exchange.ok || !tokens.id_token) {
        if ((request.headers.get("accept") ?? "").includes("text/html")) return redirect(`${origin}/?sign_in=oauth_exchange_failed`);
        return fail("oauth_exchange_failed", 401);
      }
      const infoResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
        headers: { authorization: `Bearer ${tokens.access_token}` },
      });
      const info = await infoResponse.json().catch(() => ({}));
      if (!info.sub || !info.email) {
        if ((request.headers.get("accept") ?? "").includes("text/html")) return redirect(`${origin}/?sign_in=oauth_exchange_failed`);
        return fail("oauth_exchange_failed", 401);
      }
      const now = nowIso();
      let user = await env.DB.prepare("SELECT id FROM users WHERE google_sub = ?").bind(info.sub).first();
      if (user) {
        await env.DB.prepare("UPDATE users SET email = ?, name = ?, updated_at = ? WHERE id = ?")
          .bind(info.email, info.name ?? null, now, user.id).run();
      } else {
        user = { id: randomId() };
        await env.DB.prepare("INSERT INTO users(id, google_sub, email, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
          .bind(user.id, info.sub, info.email, info.name ?? null, now, now).run();
      }
      const session = await createSession(env, user.id);
      const cookies = [
        cookieHeader(SESSION_COOKIE, session.token, SESSION_TTL_DAYS * 86400),
        cookieHeader(OAUTH_STATE_COOKIE, "", 0),
        cookieHeader("aq_oauth_next", "", 0),
      ];
      let nextPath = "/";
      const nextCookie = parseCookies(request).aq_oauth_next;
      if (nextCookie) {
        try { nextPath = safeReturnPath(decodeURIComponent(nextCookie)); } catch { /* keep default */ }
      }
      return redirect(`${origin}${nextPath === "/" ? "/?sign_in=success" : nextPath}${nextPath.includes("?") ? "&" : "?"}sign_in=success`.replace(/sign_in=success&/, "?").replace(/&&/, "&"), 302,
        { "set-cookie": cookies.join(", ") });
    }

    // ----- me -----
    if (method === "GET" && path === "/api/auth/me") {
      if (await rateLimit(env, "me:" + clientIp(request), 60, 60000)) return fail("rate_limited", 429);
      const identity = await identityForRequest(env, request);
      if (!identity) return json({ signedIn: false }, 401);
      const plan = await planForSub(env, identity.user_sub);
      return json({
        signedIn: true,
        user: { email: identity.user_email, name: identity.user_name, picture: identity.user_picture },
        plan: plan.tier,
        subscription: plan.subscription,
      });
    }

    // ----- logout -----
    if (method === "POST" && path === "/api/auth/logout") {
      if (await rateLimit(env, "logout:" + clientIp(request), 30, 60000)) return fail("rate_limited", 429);
      const token = parseCookies(request)[SHIPSESSION_COOKIE];
      if (token) {
        await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?")
          .bind(await sha256Hex(token)).run();
      }
      // Browser navigation lands on the home page; a fetch gets the JSON.
      if (acceptsHtml(request)) {
        return redirect("/", 303, {
          "set-cookie": [
            cookieHeader(SHIPSESSION_COOKIE, "", 0),
            cookieHeader(SHIPSESSION_HINT_COOKIE, "", 0),
          ].join(", "),
        });
      }
      return json({ ok: true, signedIn: false }, 200, {
        "set-cookie": [
          cookieHeader(SHIPSESSION_COOKIE, "", 0),
          cookieHeader(SHIPSESSION_HINT_COOKIE, "", 0),
        ].join(", "),
      });
    }

    // ----- pay status: read-only payments diagnostics -----
    if (method === "GET" && path === "/api/pay/status") {
      const key = payKey(env);
      const mode = key === env.PAYMENT_SECRET_KEY && key ? (key.startsWith("sk_live_") || key.startsWith("rk_live_") ? "live" : "test") : "none";
      const plans = await env.DB.prepare("SELECT id, billing_period, price_cents FROM plans WHERE price_cents > 0").all().catch(() => null);
      const products = {};
      for (const plan of plans?.results ?? []) { const priceId = resolvePriceId(env, plan); if (priceId) products[plan.id] = priceId; }
      const keysBound = payConnected(env);
      const ready = keysBound && mode !== "none" && (plans?.results ?? []).length > 0 &&
        (plans?.results ?? []).every((plan) => Boolean(products[plan.id]));
      return json({ keysBound, mode, project: env.SHIPSITE_PROJECT_ID ?? "", products, ready });
    }

    // ----- pay checkout -----
    if (method === "GET" && path === "/api/pay/checkout") {
      if (await rateLimit(env, "checkout:" + clientIp(request), 10, 60000)) return fail("rate_limited", 429);
      const planId = url.searchParams.get("plan");
      const plan = planId ? await env.DB.prepare("SELECT * FROM plans WHERE id = ?").bind(planId).first() : null;
      if (!plan || plan.price_cents <= 0) return fail("invalid_plan", 400, { plan: planId ?? null });
      if (url.searchParams.getAll("interval").some(interval => interval !== plan.billing_period)) {
        return fail("wrong_interval", 400);
      }
      const user = await userForRequest(env, request);
      if (!user) return redirect(`${sameOrigin(request)}/api/auth/google/start?next=${encodeURIComponent(`/api/pay/checkout?plan=${plan.id}`)}`);
      const orders = await activeOrders(env, user.id);
      const held = orders.find((o) => o.plan_id === plan.id);
      if (held) return redirect(`${sameOrigin(request)}/api/pay/portal`);
      if (!payConnected(env)) return fail("payment_not_connected", 503);
      const priceId = resolvePriceId(env, plan);
      if (!priceId) return fail("missing_price", 400, { plan: plan.id, interval: plan.billing_period });
      // Idempotency on double-click / network loss: a pending order for the
      // same buyer and plan younger than 15 minutes reuses its provider
      // checkout session (retrieved server-side), so no second session and no
      // second pending order is created.
      const pending = await env.DB.prepare(
        "SELECT id, checkout_session_id FROM orders WHERE user_id = ? AND plan_id = ? AND status = 'pending' AND updated_at >= ? ORDER BY updated_at DESC LIMIT 1",
      ).bind(user.id, plan.id, new Date(Date.now() - 15 * 60 * 1000).toISOString()).first();
      if (pending?.checkout_session_id) {
        const reused = await stripe(env, `checkout/sessions/${pending.checkout_session_id}`, { }, "GET");
        if (reused.ok && reused.data?.url) return redirect(reused.data.url, 302);
      }
      const origin = sameOrigin(request);
      const intro = await introCouponFor(env, plan, user.id);
      if (intro.state === "unverified") {
        // The intro price could not be verified (no coupon id configured, or
        // the buyer's order history was unreadable). Fail closed: never charge
        // the regular price on an unverified first-time discount.
        return fail("intro_unverified", 503, { detail: "intro_price_not_verifiable" });
      }
      const coupon = intro.state === "intro" ? intro.coupon : null;
      const created = await stripe(env, "checkout/sessions", {
        mode: "subscription",
        "line_items[0][price]": priceId,
        "line_items[0][quantity]": "1",
        ...(coupon ? { "discounts[0][coupon]": coupon } : {}),
        client_reference_id: user.id,
        success_url: `${origin}/api/pay/return?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/pricing/?checkout=cancelled`,
        "metadata[shipsite_project_id]": env.SHIPSITE_PROJECT_ID ?? "",
        "metadata[shipsite_tier_id]": plan.id,
        "subscription_data[metadata][shipsite_project_id]": env.SHIPSITE_PROJECT_ID ?? "",
        "subscription_data[metadata][shipsite_tier_id]": plan.id,
      });
      if (!created.ok) return fail("payment_not_connected", 503, { detail: "checkout_create_failed" });
      const session = created.data;
      const now = nowIso();
      const orderId = randomId();
      await env.DB.prepare(
        `INSERT INTO orders(id, user_id, plan_id, checkout_session_id, status, amount_cents, currency, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'pending', ?, 'USD', ?, ?)
         ON CONFLICT(checkout_session_id) DO UPDATE SET updated_at = excluded.updated_at`,
      ).bind(orderId, user.id, plan.id, session.id, plan.price_cents, now, now).run();
      try {
        await env.DB.prepare(
          "INSERT INTO shipsite_events(id, name, path, sid, props, created_at) VALUES (?, ?, '', NULL, ?, ?)",
        ).bind(randomId(), "checkout_started", JSON.stringify({
          order_id: orderId,
          provider: "stripe",
          tier: plan.id,
          interval: plan.billing_period,
          amount_usd: plan.price_cents / 100,
          currency: "USD",
          session_id: session.id,
        }), now).run();
      } catch { /* analytics must never block checkout */ }
      return redirect(session.url, 302);
    }

    // ----- pay return: never grants from the redirect alone -----
    // Payment is settled by the signed webhook/relay path (fulfilOnce), which
    // verifies mode, project, durable order, purchaser, plan, currency and
    // amount. The browser return may only refresh an entitlement the provider
    // itself already confirmed for this exact checkout session, server-side.
    if (method === "GET" && path === "/api/pay/return") {
      if (await rateLimit(env, "payreturn:" + clientIp(request), 60, 60000)) return fail("rate_limited", 429);
      const sessionId = url.searchParams.get("session_id");
      if (!sessionId || !/^[A-Za-z0-9_-]{8,256}$/.test(sessionId)) return fail("invalid_checkout", 400);
      return redirect(`${sameOrigin(request)}/?checkout=return`);
    }

    // ----- pay plan (visitor's own entitlement snapshot) -----
    if (method === "GET" && path === "/api/pay/plan") {
      if (await rateLimit(env, "payplan:" + clientIp(request), 60, 60000)) return fail("rate_limited", 429);
      const user = await userForRequest(env, request);
      if (!user) return json(await freePlanSnapshot(env));
      const orders = await activeOrders(env, user.id);
      const order = orders[0];
      if (!order) return json(await freePlanSnapshot(env));
      const { used } = await usageForPeriod(env, user.id);
      return json({
        tier: order.plan_id,
        billing_period: order.billing_period,
        ai_limit: order.ai_limit,
        ai_used: used,
        ai_remaining: Math.max(0, order.ai_limit - used),
        reset_at: order.current_period_end,
        max_input_words: order.max_input_words,
        priority: order.plan_priority > 0,
      });
    }

    // ----- pay portal -----
    // GET serves the plain "Manage or cancel subscription" links (pricing page,
    // mobile menu): signed-in subscribers go to the provider's billing portal,
    // signed-in visitors without a purchase go back to pricing, and signed-out
    // visitors go through Google sign-in first. POST keeps the same behaviour
    // for the account menu.
    if (method === "GET" && path === "/api/pay/portal") {
      if (await rateLimit(env, "portal:" + clientIp(request), 10, 60000)) return fail("rate_limited", 429);
      const user = await userForRequest(env, request);
      if (!user) return redirect(`${sameOrigin(request)}/api/auth/google/start?next=${encodeURIComponent("/api/pay/portal")}`);
      const orders = await activeOrders(env, user.id);
      if (!orders.length) return redirect(`${sameOrigin(request)}/pricing/?portal=nosub`);
      if (!payConnected(env) || !orders[0].provider_customer_id) return fail("payment_not_connected", 503);
      const origin = sameOrigin(request);
      const created = await stripe(env, "billing_portal/sessions", {
        customer: orders[0].provider_customer_id,
        return_url: `${origin}/api/pay/plan`,
      });
      if (!created.ok || !created.data.url) return fail("payment_not_connected", 503, { detail: "portal_create_failed" });
      return redirect(created.data.url, 302);
    }
    if (method === "POST" && path === "/api/pay/portal") {
      if (await rateLimit(env, "portal:" + clientIp(request), 10, 60000)) return fail("rate_limited", 429);
      const user = await userForRequest(env, request);
      if (!user) return redirect(`${sameOrigin(request)}/api/auth/google/start?next=${encodeURIComponent("/api/pay/portal")}`);
      const orders = await activeOrders(env, user.id);
      if (!orders.length) return fail("no_purchase", 403);
      if (!payConnected(env) || !orders[0].provider_customer_id) return fail("payment_not_connected", 503);
      const origin = sameOrigin(request);
      const created = await stripe(env, "billing_portal/sessions", {
        customer: orders[0].provider_customer_id,
        return_url: `${origin}/api/pay/plan`,
      });
      if (!created.ok || !created.data.url) return fail("payment_not_connected", 503, { detail: "portal_create_failed" });
      return redirect(created.data.url, 302);
    }

    // ----- pay webhook -----
    // Signed relay events take the same route; without a PAYMENT_WEBHOOK_SECRET
    // (setup, not an error) they are verified with OWNER_RELAY_SECRET instead,
    // which fails closed when that secret is absent.
    if (method === "POST" && path === "/api/pay/relay") return handlePayRelay(request, env)
    if (method === "POST" && path === "/api/pay/webhook") {
      if (await rateLimit(env, "webhook:" + clientIp(request), 120, 60000)) return fail("rate_limited", 429);
      // The raw body is read exactly once: the signature is computed over it
      // and the same text is parsed after verification.
      const body = await request.text();
      const sigHeader = request.headers.get("stripe-signature") ?? "";
      const webhookSecret = env.PAYMENT_WEBHOOK_SECRET || env.PAYMENT_SECRET_KEY || null;
      const relaySecret = env.OWNER_RELAY_SECRET ?? null;
      // Signature FIRST, fail closed: any missing, malformed or mismatched
      // signature answers 400 — never 503, never fulfillment, never a write.
      if (!sigHeader) return fail("invalid_signature", 400);
      let signedDirect = false;
      if (webhookSecret) {
        const parts = Object.fromEntries(sigHeader.split(",").map((p) => p.split("=", 2)));
        if (parts.v1 && parts.t && parts.v1 === (await hmacHexAsync(webhookSecret, `${parts.t}.${body}`))) {
          signedDirect = true;
        }
      }
      if (!signedDirect) {
        // Not the site's own Stripe signature: it may still be a signed relay
        // envelope, verified with OWNER_RELAY_SECRET only.
        const relayVerified = await verifyRelaySignature({
          secret: relaySecret,
          header: sigHeader,
          body,
        });
        if (!relayVerified.ok) return fail("invalid_signature", 400);
        // The relay handler reads the body itself; hand it a fresh Request
        // carrying the same raw body and headers.
        return handlePayRelay(new Request(request.url, {
          method: "POST",
          headers: request.headers,
          body,
        }));
      }
      let event;
      try { event = JSON.parse(body); } catch { return fail("invalid_payload", 400); }
      if (!event?.id || !event?.type) return fail("invalid_payload", 400);
      const now = nowIso();
      const inserted = await env.DB.prepare(
        "INSERT OR IGNORE INTO payment_events(provider_event_id, processed_at) VALUES (?, ?)",
      ).bind(event.id, now).run();
      if (!inserted.meta.changes) return json({ ok: true, deduped: true });
      const object = event.data?.object ?? {};
      if (event.type === "checkout.session.completed") {
        await env.DB.prepare(
          `UPDATE orders SET status = CASE
             WHEN ? = 'paid' THEN 'active' ELSE 'pending' END,
             provider_customer_id = COALESCE(?, provider_customer_id),
             provider_subscription_id = COALESCE(?, provider_subscription_id),
             updated_at = ?
           WHERE checkout_session_id = ?`,
        ).bind(object.payment_status ?? "", object.customer ?? null, object.subscription ?? null, now, object.id).run();
      } else if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
        const status = event.type === "customer.subscription.deleted" ? "canceled" : (object.status === "active" ? "active" : "past_due");
        await env.DB.prepare(
          `UPDATE orders SET status = ?, current_period_start = ?, current_period_end = ?, cancel_at_period_end = ?, updated_at = ?
           WHERE provider_subscription_id = ?`,
        ).bind(status,
          object.current_period_start ? new Date(object.current_period_start * 1000).toISOString() : null,
          object.current_period_end ? new Date(object.current_period_end * 1000).toISOString() : null,
          object.cancel_at_period_end ? 1 : 0, now, object.id).run();
      }
      // Entitlement grant parity with the relay route: pay-fulfill.mjs is
      // idempotent (grantOnce), reads ids from the event's own metadata and
      // never grants an order this site did not persist. A write failure
      // throws so the provider retries.
      try { await fulfillStripeEvent(event, env); } catch { return fail("fulfillment_failed", 500); }
      return json({ ok: true });
    }

    // ----- AI quiz -----
    if (path === "/api/ai/quiz" || /^\/api\/ai\/quiz\/[^/]+$/.test(path)) {
      const user = await userForRequest(env, request);
      if (!user) return fail("google_auth_required", 401);
      const orders = await activeOrders(env, user.id);
      const order = orders[0];
      if (!order) return fail("plan_required", 403, { detail: "paid_plan_required" });

      if (method === "POST") {
        if (await rateLimit(env, "aiquiz:" + user.id, 6, 60000)) return fail("rate_limited", 429);
        let body;
        try { body = await request.json(); } catch { return fail("invalid_payload", 400); }
        const source = typeof body?.source_text === "string" ? body.source_text.trim() : "";
        const questionCount = Number.isInteger(body?.question_count) ? body.question_count : 10;
        const consent = body?.consent === true;
        if (!source) return fail("source_required", 400);
        if (!consent) return fail("consent_required", 400);
        if (questionCount < 1 || questionCount > 20) return fail("invalid_question_count", 400);
        const words = source.split(/\s+/).filter(Boolean).length;
        if (words > order.max_input_words) {
          return fail("too_long", 413, { max_input_words: order.max_input_words, word_count: words, workaround: "Trim the source to fit the limit, then try again." });
        }
        if (!env.LLM_API_KEY) return fail("api_key_missing", 503);
        const idempotencyKey = typeof body?.idempotency_key === "string" && body.idempotency_key ? body.idempotency_key : null;
        if (idempotencyKey) {
          const existing = await env.DB.prepare("SELECT * FROM ai_jobs WHERE account_id = ? AND idempotency_key = ?")
            .bind(user.id, idempotencyKey).first();
          if (existing) {
            const same = existing.word_count === words && existing.question_count === questionCount;
            return same
              ? json({ id: existing.id, status: existing.status, poll_url: `/api/ai/quiz/${existing.id}`, reused: true }, existing.status === "done" ? 200 : 202)
              : fail("idempotency_key_conflict", 409);
          }
        }
        const { used } = await usageForPeriod(env, user.id);
        if (used >= order.ai_limit) return fail("quota_exhausted", 403, { ai_limit: order.ai_limit, reset_at: order.current_period_end });
        const now = nowIso();
        const jobId = randomId();
        await env.DB.prepare(
          `INSERT INTO ai_jobs(id, account_id, access, status, idempotency_key, source_text, question_count, word_count, consent_at,
             priority, quota_counted, lease_until, created_at, updated_at, expires_at, purge_at)
           VALUES (?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, 1, NULL, ?, ?, ?, ?)`,
        ).bind(jobId, user.id, order.plan_id === "free" ? "free" : "paid", idempotencyKey, source, questionCount, words, now, order.plan_priority, now, now,
          new Date(Date.now() + 7 * 86400000).toISOString(), new Date(Date.now() + 30 * 86400000).toISOString()).run();
        ctx?.waitUntil?.(processQueue(env).catch(() => {}));
        return json({ id: jobId, status: "queued", poll_url: `/api/ai/quiz/${jobId}` }, 202);
      }

      if (method === "GET") {
        if (await rateLimit(env, "aijob:" + user.id, 60, 60000)) return fail("rate_limited", 429);
        const jobId = path.split("/").pop();
        const job = await env.DB.prepare("SELECT * FROM ai_jobs WHERE id = ? AND account_id = ?").bind(jobId, user.id).first();
        if (!job) return fail("job_not_found", 404);
        const response = { id: job.id, status: job.status, question_count: job.question_count, created_at: job.created_at };
        if (job.status === "done") {
          response.result = safeParse(job.result_json);
          if (job.expires_at < nowIso()) response.expired = true;
        } else if (job.status === "failed") {
          response.error = job.error_code ?? "generation_failed";
        }
        return json(response);
      }
      return fail("method_not_allowed", 405);
    }

    // ----- contact -----
    if (method === "POST" && path === "/api/_site/contact") {
      if (!env.DB) return fail("storage_unavailable", 503);
      if (await rateLimit(env, "contact:" + clientIp(request), 5, 3600000)) return fail("rate_limited", 429);
      let body;
      try { body = await request.json(); } catch { return fail("invalid_payload", 400); }
      const name = typeof body?.name === "string" ? body.name.trim() : "";
      const email = typeof body?.email === "string" ? body.email.trim() : "";
      const message = typeof body?.message === "string" ? body.message.trim() : "";
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail("invalid_email", 400);
      if (!message || message.length < 2) return fail("message_required", 400);
      if (message.length > 5000) return fail("too_long", 413);
      const idempotencyKey = typeof body?.idempotency_key === "string" && body.idempotency_key ? body.idempotency_key : "";
      const keyHash = idempotencyKey ? await sha256Hex(idempotencyKey) : null;
      if (keyHash) {
        const existing = await env.DB.prepare("SELECT id FROM shipsite_contact_messages WHERE idempotency_key_hash = ?").bind(keyHash).first();
        if (existing) return json({ ok: true, id: existing.id, deduped: true });
      }
      // The inbox contract: one row per message with id "msg_" + 16 hex, the
      // page the visitor wrote from, and the message itself as payload JSON.
      const bytes = crypto.getRandomValues(new Uint8Array(8));
      const id = "msg_" + [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
      const payload = JSON.stringify({ name: name || "", email, message });
      const formPath = typeof body?.path === "string" && body.path.startsWith("/") ? body.path.slice(0, 256) : "/contact/";
      const result = await env.DB.prepare(
        `INSERT INTO shipsite_contact_messages(id, path, payload, name, email, message, idempotency_key_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(id, formPath, payload, name || "visitor", email, message, keyHash, nowIso()).run();
      if (!result.meta.changes) return fail("duplicate_message", 409);
      return json({ ok: true, stored: true, id }, 201);
    }

    // ----- product events (the kit's funnel/analytics beacon) -----
    if (method === "POST" && path === "/api/_site/events") {
      if (!env.DB) return fail("storage_unavailable", 503);
      let body;
      try { body = await request.json(); } catch { return fail("invalid_payload", 400); }
      const name = typeof body?.name === "string" ? body.name : "";
      if (!EVENT_NAME_RE.test(name)) return fail("invalid_payload", 400);
      // Server-only measurement names are never accepted from a browser: a
      // visitor post cannot mint a trial_task, checkout or purchase row.
      if (SERVER_ONLY_EVENTS.has(name.toLowerCase())) return fail("server_only_event", 400);
      const pathValue = eventPath(body?.path);
      const sid = typeof body?.sid === "string" && EVENT_SID_RE.test(body.sid) ? body.sid : "";
      // Aggregate rows keep no identifiers and no attribution: no sid, referrer host,
      // utm or any other prop. The build this visit was rendered from
      // (props.site_version_id, carried from the page's own shipsite-version meta tag),
      // the probe flag of an automated browser and the visit's entrance flag are
      // measurement about the build, not visitor attribution, so they stay: a page view
      // has to be attributable to a build. Anything else is dropped here; never infer a
      // version from the timestamp. A row with a session id keeps the kit's own props,
      // filtered through the same allowlist.
      const src = body?.props && typeof body.props === "object" ? body.props : {};
      const props = JSON.stringify(eventProps(src, name, Boolean(sid)));
      await env.DB.prepare(
        `INSERT INTO shipsite_events(id, name, path, sid, props, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(randomId(), name, pathValue, sid || null, props, nowIso()).run();
      return json({ ok: true }, 202);
    }

    return fail("not_found", 404);
  } catch (error) {
    console.error("api_error", path, error?.message ?? error);
    return fail("internal_error", 500);
  }
}

const safeParse = (text) => {
  try { return JSON.parse(text); } catch { return null; }
};

// ---------- AI queue worker (scheduled; Studio first, FIFO within a tier) ----------

const AI_JOB_TIMEOUT_MS = 120000;

// ----- trial_task settlement (server-only; backend/trial-task.mjs) -----
// One row per logical job, from server evidence only: access from the
// entitlement reserved at creation, outcome from the stored delivery,
// allowance and hit from the plan actually backing the account.
async function settleTrialFor(env, job, outcome, reason) {
  try {
    if (!env.SHIPSITE_PROJECT_ID || !job.access) return;
    const access = job.access === "free" ? "free" : "paid";
    const planRow = access === "free"
      ? await env.DB.prepare("SELECT ai_limit FROM plans WHERE id = 'free'").first()
      : await env.DB.prepare(
          `SELECT p.ai_limit AS ai_limit FROM plans p JOIN orders o ON o.plan_id = p.id
           WHERE o.user_id = ? AND o.status = 'active' ORDER BY o.updated_at DESC LIMIT 1`,
        ).bind(job.account_id).first();
    const allowance = planRow ? planRow.ai_limit : null;
    const now = Date.now();
    const periodStart = new Date(now - (now % (30 * 86400000))).toISOString();
    const usedRow = await env.DB.prepare(
      "SELECT COALESCE(SUM(success_count), 0) AS used FROM usage_counters WHERE account_id = ? AND period_start = ?",
    ).bind(job.account_id, periodStart).first();
    let hit = 0;
    if (allowance !== null && (usedRow?.used ?? 0) >= allowance) {
      hit = (await accountHasTrialHit(env, env.SHIPSITE_PROJECT_ID, job.account_id, job.id)) ? 0 : 1;
    }
    await settleTrialTask(env, {
      projectId: env.SHIPSITE_PROJECT_ID,
      jobId: job.id,
      access,
      outcome,
      reason,
      costMicros: null, // no cost ledger yet: unknown, stays null
      allowance,
      hit,
      coveredFrom: nowIso(), // continuous measurement only from this policy on
      occurredAt: nowIso(),
    });
  } catch {
    // settlement must never break the queue
  }
}

export async function processQueue(env) {
  const jobs = await env.DB.prepare(
    `SELECT * FROM ai_jobs WHERE status = 'queued'
     ORDER BY priority DESC, created_at ASC LIMIT 5`,
  ).all();
  for (const job of jobs.results ?? []) {
    const now = Date.now();
    const lease = await env.DB.prepare(
      `UPDATE ai_jobs SET status = 'running', lease_until = ?, updated_at = ?
       WHERE id = ? AND status IN ('queued', 'running')
       AND (lease_until IS NULL OR lease_until < ?)`,
    ).bind(new Date(now + AI_JOB_TIMEOUT_MS).toISOString(), nowIso(), job.id, nowIso()).run();
    if (!lease.meta.changes) continue;
    try {
      if (!env.LLM_API_KEY) throw Object.assign(new Error("api_key_missing"), { code: "api_key_missing" });
      const result = await generateWithLlm(env, job.source_text, job.question_count);
      await env.DB.prepare(
        `UPDATE ai_jobs SET status = 'done', result_json = ?, error_code = NULL, lease_until = NULL, updated_at = ? WHERE id = ?`,
      ).bind(JSON.stringify(result), nowIso(), job.id).run();
      const periodStart = new Date(now - (now % (30 * 86400000))).toISOString();
      await env.DB.prepare(
        `INSERT INTO usage_counters(id, visitor_id, account_id, route, period_start, period_end, success_count)
         VALUES (?, ?, ?, 'ai', ?, ?, 1)
         ON CONFLICT(visitor_id, account_id, route, period_start) DO UPDATE SET success_count = success_count + 1`,
      ).bind(randomId(), "account:" + job.account_id, job.account_id, periodStart, job.updated_at).run();
      await settleTrialFor(env, job, "ok", null);
    } catch (error) {
      await env.DB.prepare(
        `UPDATE ai_jobs SET status = 'failed', error_code = ?, quota_counted = 0, lease_until = NULL, updated_at = ? WHERE id = ?`,
      ).bind(String(error?.code ?? "generation_failed"), nowIso(), job.id).run();
      await settleTrialFor(env, job, "error", String(error?.code ?? "generation_failed"));
    }
  }
}

async function generateWithLlm(env, sourceText, questionCount) {
  const base = env.LLM_BASE_URL || "https://api.openai.com/v1";
  const model = env.LLM_MODEL || "gpt-4o-mini";
  const response = await fetch(`${base.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${env.LLM_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      model,
      temperature: 0.3,
      messages: [
        { role: "system", content: `You write study quizzes. Return strict JSON: {"questions":[{"question","answer"," distractors":[three wrong answers],"type":"mcq"|"short-answer"}]} with exactly ${questionCount} questions grounded in the source. No commentary.`.replace('" distractors"', '"distractors"') },
        { role: "user", content: sourceText.slice(0, 60000) },
      ],
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error("llm_error_" + response.status), { code: "generation_failed" });
  const text = data?.choices?.[0]?.message?.content ?? "";
  const match = text.match(/\{[\s\S]*\}/);
  let parsed;
  try { parsed = JSON.parse(match ? match[0] : text); } catch { throw Object.assign(new Error("llm_parse"), { code: "generation_failed" }); }
  const questions = Array.isArray(parsed.questions) ? parsed.questions.filter((q) => q && typeof q.question === "string") : [];
  if (!questions.length) throw Object.assign(new Error("llm_empty"), { code: "generation_failed" });
  return { generated_at: nowIso(), model, questions: questions.slice(0, questionCount) };
}

// ---------- scheduled entry ----------

export async function handleScheduled(env, ctx) {
  // purge expired sessions
  await env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(nowIso()).run();
  await env.DB.prepare("DELETE FROM rate_limits WHERE expires_at < ?").bind(Date.now()).run();
  await ctx.waitUntil?.(processQueue(env).catch(() => {}));
}
