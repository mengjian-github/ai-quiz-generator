// Test-only environment factory for the offline checkout harness. It provides
// only what the Worker API reads in these tests (a D1-shaped DB, the project id
// and a fake Stripe key); no network call is made — the provider is injected
// through env.__payProvider by tests/offline-checkout.test.mjs.
export function createApiEnv(overrides = {}) {
  return {
    SHIPSITE_ENVIRONMENT: "preview",
    DB: overrides.DB || null,
    SHIPSITE_PROJECT_ID: overrides.SHIPSITE_PROJECT_ID || "",
    PAYMENT_SECRET_KEY: overrides.PAYMENT_SECRET_KEY || "",
    PAYMENT_PRICE_IDS: overrides.PAYMENT_PRICE_IDS || "",
    __payProvider: overrides.__payProvider || null,
    ...overrides,
  };
}
