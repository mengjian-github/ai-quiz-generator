// Test-only environment factory for the offline checkout harness. It provides
// only what the Worker API reads in these tests (a D1-shaped DB, the project id
// and a fake Stripe key); no network call is made — the provider is injected
// through env.__payProvider by tests/offline-checkout.test.mjs.
//
// Stripe TEST credentials and test prices bind here, by environment variable
// only. Live keys and live prices are never read:
//   PAYMENT_SECRET_KEY        a Stripe secret key. Only a sk_test_… key counts
//                             as a bound test credential; sk_live_… is refused.
//   PAYMENT_PUBLISHABLE_KEY   the matching pk_test_… key (informational).
//   PAYMENT_TEST_PRICE_IDS    JSON map of plan id -> Stripe test price id.
// Every plan approved in content/pricing.json must resolve to a test price id.
// A missing, malformed or unparsable id is reported explicitly unavailable —
// it is never silently mapped onto another plan, a live price or a fallback.

export const TEST_PLAN_CATALOG = Object.freeze({
  "pro": Object.freeze({
    tier: "pro", interval: "month", currency: "USD",
    introAmountCents: 300, amountCents: 900,
    pricingCopy: "$3 for your first month (new customers only), then $9/mo",
  }),
  "pro-annual": Object.freeze({
    tier: "pro", interval: "year", currency: "USD",
    amountCents: 9000,
    pricingCopy: "$7.50/mo, save 17%, billed $90 yearly",
  }),
  "studio": Object.freeze({
    tier: "studio", interval: "month", currency: "USD",
    amountCents: 2900,
    pricingCopy: "$29/mo",
  }),
  "studio-annual": Object.freeze({
    tier: "studio", interval: "year", currency: "USD",
    amountCents: 29000,
    pricingCopy: "$24.17/mo, billed $290 yearly",
  }),
});

// Stripe price ids are "price_" plus at least a short alphanumeric id; both
// test and live prices share the shape, so this only checks the format. The
// live/live-key boundary is enforced by which env vars are read: this module
// reads PAYMENT_TEST_PRICE_IDS, never the live PAYMENT_PRICE_IDS map.
const TEST_PRICE_ID_RE = /^price_[A-Za-z0-9]{8,}$/;

function readTestPriceIds(env) {
  const raw = typeof env.PAYMENT_TEST_PRICE_IDS === "string" ? env.PAYMENT_TEST_PRICE_IDS.trim() : "";
  if (!raw) return { map: null, parseError: null };
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { map: null, parseError: "PAYMENT_TEST_PRICE_IDS is not a JSON object" };
    }
    return { map: parsed, parseError: null };
  } catch {
    return { map: null, parseError: "PAYMENT_TEST_PRICE_IDS is not valid JSON" };
  }
}

/**
 * Resolve this site's test checkout configuration from the bound environment.
 * Returns the credentials state, one entry per approved plan and an overall
 * `available` flag. `available` is false unless ONLY a test secret key is
 * bound and every plan has a usable test price id; `unavailableReason` names
 * the first blocking gap so callers can keep purchasing disabled honestly.
 */
export function resolveTestCheckoutConfig(env = {}) {
  const secretKey = typeof env.PAYMENT_SECRET_KEY === "string" ? env.PAYMENT_SECRET_KEY.trim() : "";
  const publishableKey = typeof env.PAYMENT_PUBLISHABLE_KEY === "string" ? env.PAYMENT_PUBLISHABLE_KEY.trim() : "";
  const credentials = {
    provider: "stripe",
    mode: "test",
    secretKeyBound: secretKey.startsWith("sk_test_"),
    publishableKeyBound: publishableKey.startsWith("pk_test_"),
    liveKeyRefused: secretKey.startsWith("sk_live_") || publishableKey.startsWith("pk_live_"),
  };
  const { map, parseError } = readTestPriceIds(env);
  const prices = {};
  for (const [planId, plan] of Object.entries(TEST_PLAN_CATALOG)) {
    const priceId = map && typeof map[planId] === "string" ? map[planId].trim() : "";
    prices[planId] = TEST_PRICE_ID_RE.test(priceId)
      ? Object.freeze({ planId, ...plan, priceId, available: true, unavailableReason: null })
      : Object.freeze({
          planId, ...plan, priceId: priceId || null, available: false,
          unavailableReason: parseError ?? (priceId ? "malformed_price_id" : "missing_test_price_id"),
        });
  }
  const allPricesAvailable = Object.values(prices).every((price) => price.available);
  return Object.freeze({
    mode: "test",
    credentials,
    prices: Object.freeze(prices),
    available: credentials.secretKeyBound && !credentials.liveKeyRefused && allPricesAvailable,
    unavailableReason: credentials.liveKeyRefused ? "live_key_refused"
      : !credentials.secretKeyBound ? "test_secret_key_missing"
      : parseError ?? (!allPricesAvailable ? "test_price_ids_missing" : null),
  });
}

export function createApiEnv(overrides = {}) {
  return {
    SHIPSITE_ENVIRONMENT: "preview",
    DB: overrides.DB || null,
    SHIPSITE_PROJECT_ID: overrides.SHIPSITE_PROJECT_ID || "",
    PAYMENT_SECRET_KEY: overrides.PAYMENT_SECRET_KEY || "",
    PAYMENT_PRICE_IDS: overrides.PAYMENT_PRICE_IDS || "",
    PAYMENT_TEST_PRICE_IDS: overrides.PAYMENT_TEST_PRICE_IDS || "",
    PAYMENT_PUBLISHABLE_KEY: overrides.PAYMENT_PUBLISHABLE_KEY || "",
    __payProvider: overrides.__payProvider || null,
    ...overrides,
  };
}
