// CSP script-src (CSP_SCRIPT_SRC wrangler var):
//   unset / anything else -> no script-src of either kind (the default). The
//                            enforced header still carries base-uri,
//                            object-src, frame-src, frame-ancestors and
//                            form-action on every response.
//   "enforce"             -> script-src joins the enforced header, by an
//                            explicit per-site decision.
// The default used to be Content-Security-Policy-Report-Only with no report
// endpoint: it enforced nothing, reported nowhere, and every browser logged a
// console error about it on every page, which the QA tester reported as the
// site's defect (Mashup Creator run_0a7bd2d5-2e9-infra-qa, 2026-11-14).
// Enforcing by default is not safe yet: the sites' ad and analytics tags load
// scripts the allowlist cannot foresee, and a blocked script is a broken tool
// or lost revenue that nothing on the page reports.
// The enforce allowlist comes from dist/__shipsite/csp.json (written by the
// postbuild generate-csp-manifest.mjs): per-route sha256 hashes for inline
// scripts plus the sanctioned external script hosts, with 'wasm-unsafe-eval'
// and blob: for the in-browser tools (WebAssembly decoders, blob-URL workers
// and audio worklets). A missing manifest or an unmapped route fails open: no
// script-src is sent for that response, with a console note so the gap is
// observable.
const cspManifestCache = new WeakMap();

import { handleApi } from "./backend/api.mjs";
import { handleShipsiteAuth } from "./lib/shipsite-auth.mjs";
import { handleShipsiteRelay } from "./lib/shipsite-relay.mjs";
import { fulfillStripeEvent } from "./backend/pay-fulfill.mjs";

export const scheduled = (event, env, ctx) => handleScheduled(env, ctx);


// The site's analytics report through its own Content-Security-Policy. A
// feature that reaches another host (sign-in, payments, a model download)
// adds that host to the header's connect-src or script-src; the measurement
// hosts stay beside it, whatever else the header names. Pitch Changer
// (2026-12-10): the build that turned sign-in on wrote `connect-src 'self'`
// plus Google's sign-in hosts, and every GA4 and Plausible hit was refused
// while the page still carried both tags. withMeasurementHosts runs on the
// final header, so the header can grow anywhere above it. A directive the
// header leaves out allows everything already; with default-src only, the
// directive is spelled out from it. Must stay a superset of what
// shared/measurement-csp.ts reads on the live page.
const MEASUREMENT_SCRIPT_HOSTS = [
  "https://www.googletagmanager.com", "https://*.googletagmanager.com",
  "https://www.google-analytics.com", "https://*.google-analytics.com",
  "https://www.clarity.ms", "https://*.clarity.ms",
  "https://static.cloudflareinsights.com",
  "https://plausible.io",
];
const MEASUREMENT_CONNECT_HOSTS = [
  ...MEASUREMENT_SCRIPT_HOSTS,
  "https://*.analytics.google.com", "https://www.google.com",
  "https://cloudflareinsights.com",
];

/** `policy` with the measurement hosts (plus `extraHosts`: the site's own Plausible and ad hosts from csp.json) in its connect-src and script-src. */
export function withMeasurementHosts(policy, extraHosts = []) {
  const parts = String(policy ?? "").split(";").map((part) => part.trim()).filter(Boolean);
  const named = (name) => parts.findIndex((part) => part.split(/\s+/)[0].toLowerCase() === name);
  const fallback = named("default-src");
  for (const [directive, hosts] of [["connect-src", MEASUREMENT_CONNECT_HOSTS], ["script-src", MEASUREMENT_SCRIPT_HOSTS]]) {
    let at = named(directive);
    if (at < 0) {
      if (fallback < 0) continue;
      parts.push(`${directive} ${parts[fallback].split(/\s+/).slice(1).join(" ")}`.trim());
      at = parts.length - 1;
    }
    const [name, ...sources] = parts[at].split(/\s+/);
    const kept = sources.filter((source) => source.toLowerCase() !== "'none'");
    const have = new Set(kept.map((source) => source.toLowerCase()));
    const added = [...hosts, ...extraHosts.filter((host) => /^https:\/\/[a-z0-9*.-]+$/i.test(String(host)))].filter((host) => !have.has(host.toLowerCase()) && have.add(host.toLowerCase()));
    if (!added.length && kept.length === sources.length) continue;
    parts[at] = [name, ...(kept.length || added.length ? [...kept, ...added] : ["'none'"])].join(" ");
  }
  return parts.join("; ");
}

function loadCspManifest(env, requestUrl) {
  let cached = cspManifestCache.get(env.ASSETS);
  if (!cached) {
    cached = env.ASSETS.fetch(new URL("/__shipsite/csp.json", requestUrl))
      .then(async (response) => {
        if (!response.ok) throw new Error(`status_${response.status}`);
        const manifest = await response.json();
        if (!manifest || typeof manifest !== "object" || typeof manifest.routes !== "object" || manifest.routes === null) {
          throw new Error("malformed_manifest");
        }
        return manifest;
      })
      .catch((error) => {
        console.warn(`csp-manifest-unavailable: withholding script-src (fail-open): ${error?.message ?? error}`);
        return null;
      });
    cspManifestCache.set(env.ASSETS, cached);
  }
  return cached;
}

// Request pathname -> manifest route key. Must stay behavior-identical to
// routeKeyForDistPath in scripts/generate-csp-manifest.mjs.
export function cspRouteKey(pathname) {
  let path = pathname;
  if (path.endsWith("/index.html")) path = path.slice(0, -"/index.html".length);
  else if (path.endsWith(".html")) path = path.slice(0, -".html".length);
  while (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  return path === "" ? "/" : path;
}

// huggingface.co answers a model download whose Referer is a *.workers.dev
// page with a 404 and no CORS header, while the same request with no Referer,
// or with a custom-domain or pages.dev Referer, gets its CDN redirect and
// Access-Control-Allow-Origin (measured 2026-11-17). Under
// strict-origin-when-cross-origin every preview's on-device model failed to
// load and the tool fell back silently (Mashup Creator HTDemucs). A page on
// workers.dev (previews, dev Workers, a site with no domain yet) therefore
// sends no Referer off its own origin; a site on its own domain keeps the
// default policy, so ad networks, partners' referral reports and API keys
// restricted by referrer still see where the visitor came from. Must stay
// behavior-identical to referrerPolicyFor in worker.backend.mjs.
export function referrerPolicyFor(requestUrl) {
  let host = "";
  try { host = new URL(requestUrl).hostname.toLowerCase(); } catch { /* unparsable: strictest */ return "same-origin"; }
  return host === "workers.dev" || host.endsWith(".workers.dev") ? "same-origin" : "strict-origin-when-cross-origin";
}

// Search hygiene the asset layer leaves out (claude-seo audit of Beat Maker,
// 2026-11-18). Must stay behavior-identical to the same functions in
// worker.backend.mjs.
// - A visitor or crawler on plain http is sent to https once, permanently.
//   HSTS only works after a first https visit, and http answered 200, so
//   every page also existed at a second, insecure URL. Local hosts
//   (wrangler dev, the local stack) keep http.
export function httpsRedirectFor(requestUrl) {
  let url;
  try { url = new URL(requestUrl); } catch { return null; }
  if (url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || /^[\d.]+$/.test(host) || host.startsWith("[")) return null;
  url.protocol = "https:";
  return url.toString();
}

// - A page or crawler request is moved with 301. Any other method (a
//   webhook or form POST sent to http) gets 308, because a 301 lets the
//   client resend it as a GET without its body.
export function httpsRedirectStatus(method) {
  return method === "GET" || method === "HEAD" ? 301 : 308;
}

// - The asset layer's trailing-slash redirect (/pricing -> /pricing/) is a
//   307, which says "temporary"; the slash URL is the canonical one for
//   good, so the redirect says so (308 keeps the method like 307 does).
export function permanentRedirectStatus(status) {
  return status === 307 ? 308 : status;
}

// - Next's hashed build output (/_next/static/), and the platform files
//   emit-static-assets.mjs names by their hash (/__shipsite/static/), never
//   change under their name, yet they were served max-age=0, so every page
//   view re-checked every script and stylesheet. Hashed files are cached for
//   a year, on a 304 too, since a revalidation answer replaces the cached
//   headers.
export function cacheControlFor(pathname, status) {
  return (status === 200 || status === 304) && (pathname.startsWith("/_next/static/") || pathname.startsWith("/__shipsite/static/")) ? "public, max-age=31536000, immutable" : null;
}

export function publicHostRedirect(request, env) {
  if (env.SHIPSITE_ENVIRONMENT !== "production" || !["GET", "HEAD"].includes(request.method)) return null;
  const url = new URL(request.url);
  let site;
  try { site = new URL(env.NEXT_PUBLIC_SITE_URL); } catch { return null; }
  if (site.protocol !== "https:" || site.port || site.pathname !== "/" || url.port || url.protocol !== "https:" ||
      !site.hostname.includes(".") || /(?:^|\.)(?:workers\.dev|pages\.dev|localhost)$/.test(site.hostname)) return null;
  const twin = site.hostname.startsWith("www.") ? site.hostname.slice(4) : "www." + site.hostname;
  if (url.hostname !== twin || !/^\/(?:[a-z0-9-]+\/)*[a-z0-9-]*$|^\/(?:robots\.txt|sitemap\.xml)$/i.test(url.pathname) ||
      /\/(?:api|auth|oauth|callback|login|logout|sign-?in|sign-?up|account|billing|checkout|pay|payment|webhook|admin)(?:\/|$)/i.test(url.pathname) ||
      /(?:^|[?&])(?:code|token|state|session_id)=/i.test(url.search)) return null;
  url.hostname = site.hostname;
  return url.href;
}

// Keep only public content-addressed styles at the edge. Never substitute a
// different version for a replay, or cache the HTML of a missing asset.
async function retainedStyle(request, response, env, ctx) {
  const url = new URL(request.url);
  if (env.SHIPSITE_ENVIRONMENT !== "production" || request.method !== "GET" || url.search ||
      request.headers.has("Authorization") || request.headers.has("Range") ||
      !/^\/(?:_next\/static\/(?:chunks|css)|__shipsite\/static)\/(?:recipe\.)?[a-z0-9_-]{8,}\.css$/i.test(url.pathname)) return response;
  try {
    const cache = globalThis.caches?.default;
    if (!cache) return response;
    if (response.status === 404) {
      const old = await cache.match(url.href);
      if (old?.status === 200 && old.headers.get("X-Shipsite-Style") === "1" && /^text\/css\b/i.test(old.headers.get("Content-Type"))) return old;
    }
    if (ctx?.waitUntil && response.status === 200 && /^text\/css\b/i.test(response.headers.get("Content-Type")) &&
        !response.headers.has("Set-Cookie") && !/private|no-store/i.test(response.headers.get("Cache-Control"))) {
      const copy = new Response(response.clone().body, { headers: {
        "Content-Type": "text/css; charset=utf-8", "Cache-Control": "public, max-age=2592000, immutable", "X-Shipsite-Style": "1",
      } });
      ctx.waitUntil(cache.put(url.href, copy).catch(() => {}));
    }
  } catch { /* Cache availability never blocks asset delivery. */ }
  return response;
}

// ---------- Stripe webhook signature verification ----------

// The site's own Stripe webhook: POST /api/pay/webhook — the path the Stripe
// dashboard and the platform's webhook registration name for this project, and
// the one backend/pay-fulfill.mjs documents. The signature is checked over the
// exact raw UTF-8 body with this endpoint's webhook secret (the TEST endpoint's
// whsec_… secret while the site runs Stripe test mode); a missing, malformed,
// wrong or stale signature is answered 400 and the event never reaches
// fulfillStripeEvent, so no entitlement, order update or Studio event is
// written for it. A missing secret is a configuration gap (503), never a
// reason to process unverified events.
const STRIPE_WEBHOOK_PATH = "/api/pay/webhook";
const STRIPE_SIGNATURE_HEADER = "stripe-signature";
// Stripe's default webhook tolerance: a signed request older than this is
// a replay and is refused.
const STRIPE_TOLERANCE_SECONDS = 300;

const stripeUtf8 = (value) => new TextEncoder().encode(value);

const stripeTimingSafeEqual = (a, b) => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
};

const isLowerHex = (value) => /^[0-9a-f]+$/.test(value);

/**
 * Verify a Stripe-Signature header ("t=…,v1=…") over the exact raw body.
 * Returns { ok: true, timestamp } or { ok: false, status, reason } — never
 * throws, and never touches business data.
 */
export async function verifyStripeSignature({ secret, header, body }) {
  if (!secret) return { ok: false, status: 503, reason: "STRIPE_WEBHOOK_SECRET is not set; the webhook cannot be verified" };
  if (typeof header !== "string" || header.length === 0) return { ok: false, status: 400, reason: "signature missing" };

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
  if (!t || !/^\d{1,15}$/.test(t)) return { ok: false, status: 400, reason: "signature malformed" };
  if (!v1 || !isLowerHex(v1) || v1.length !== 64) return { ok: false, status: 400, reason: "signature malformed" };

  const key = await crypto.subtle.importKey("raw", stripeUtf8(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = await crypto.subtle.sign("HMAC", key, stripeUtf8(`${t}.${body}`));
  const expected = new Uint8Array(digest);
  const provided = new Uint8Array(v1.match(/.{2}/g).map((byte) => parseInt(byte, 16)));
  if (!stripeTimingSafeEqual(expected, provided)) return { ok: false, status: 400, reason: "signature mismatch" };

  const seconds = Number(t);
  const skew = Math.abs(Math.floor(Date.now() / 1000) - seconds);
  if (skew > STRIPE_TOLERANCE_SECONDS) return { ok: false, status: 400, reason: "stale signature" };
  return { ok: true, timestamp: seconds };
}

const webhookResponse = (status, payload) => new Response(JSON.stringify(payload), {
  status,
  headers: { "content-type": "application/json; charset=utf-8" },
});

/**
 * POST /api/pay/webhook: verify the signature first, then hand the verified
 * event to fulfillStripeEvent. { received: true } is answered only after the
 * D1 writes commit; a fulfillment failure throws so the provider retries and
 * the event is never falsely acknowledged. An event that carries nothing to
 * fulfill for this project still answers { received: true } so it is not
 * retried.
 */
export async function handleStripeWebhook(request, env) {
  if (request.method.toUpperCase() !== "POST") return webhookResponse(405, { received: false, error: "method_not_allowed" });

  const secret = typeof env?.STRIPE_WEBHOOK_SECRET === "string" && env.STRIPE_WEBHOOK_SECRET ? env.STRIPE_WEBHOOK_SECRET : null;
  if (!secret) return webhookResponse(503, { received: false, error: "webhook_not_configured" });

  // The raw body is what the signature covers; it is never re-serialised.
  const body = await request.text();
  const verified = await verifyStripeSignature({
    secret,
    header: request.headers.get(STRIPE_SIGNATURE_HEADER) ?? "",
    body,
  });
  if (!verified.ok) {
    return webhookResponse(verified.status ?? 400, {
      received: false,
      error: verified.status === 503 ? "webhook_not_configured" : "invalid_signature",
      detail: verified.reason,
    });
  }

  let event;
  try {
    event = JSON.parse(body);
  } catch {
    return webhookResponse(400, { received: false, error: "invalid_payload" });
  }
  if (!event || typeof event !== "object" || Array.isArray(event) || typeof event.type !== "string" || !event.type) {
    return webhookResponse(400, { received: false, error: "invalid_payload" });
  }

  await fulfillStripeEvent(event, env);
  return webhookResponse(200, { received: true });
}

// Test-facing router (offline checkout harness): the same API path the live
// fetch uses — platform auth mount, relay mount, then the site's handleApi —
// without static assets or redirect layers. Injected env supplies bindings.
export function createRouter({ projectId } = {}) {
  return {
    async handle(request, env, ctx) {
      const authResponse = await handleShipsiteAuth(request, env, { projectId });
      if (authResponse) return authResponse;
      const relayResponse = await handleShipsiteRelay(request, env, { projectId, fulfill: (event, e) => fulfillStripeEvent(event, e) });
      if (relayResponse) return relayResponse;
      const { pathname } = new URL(request.url);
      if (pathname === STRIPE_WEBHOOK_PATH) return handleStripeWebhook(request, env);
      if (pathname === "/api" || pathname.startsWith("/api/")) return handleApi(request, env, ctx);
      return new Response("not found", { status: 404 });
    },
  };
}

export default {
  async fetch(request, env, ctx) {
    const incoming = new URL(request.url);
    if (env.SHIPSITE_ENVIRONMENT === "production" && incoming.hostname.endsWith(".workers.dev") &&
        env.NEXT_PUBLIC_SITE_URL?.startsWith("https://")) {
      const target = new URL(env.NEXT_PUBLIC_SITE_URL);
      if (!target.hostname.endsWith(".workers.dev")) {
        target.pathname = incoming.pathname;
        target.search = incoming.search;
        return Response.redirect(target.href, 301);
      }
    }
    const secureUrl = httpsRedirectFor(request.url);
    if (secureUrl) return new Response(null, { status: httpsRedirectStatus(request.method), headers: { Location: secureUrl, "Cache-Control": "public, max-age=3600" } });
    const canonical = publicHostRedirect(request, env);
    if (canonical) return Response.redirect(canonical, 308);
    // Platform-owned auth and relay kit: mounted before the static fallback,
    // the catch-all 404 and handleApi, so Google sign-in and relayed Stripe
    // events are handled by lib/shipsite-auth.mjs and lib/shipsite-relay.mjs.
    // /api/auth/me and /api/auth/logout stay on the site's own handlers below
    // these mounts; /api/pay/webhook is handled by handleStripeWebhook below,
    // which verifies Stripe-Signature before any event reaches fulfillment
    // (owner-accounts.md).
    const authResponse = await handleShipsiteAuth(request, env, { projectId: "prj_4bb35255-bae" });
    if (authResponse) return authResponse;

    const relayResponse = await handleShipsiteRelay(request, env, { projectId: "prj_4bb35255-bae", fulfill: (event, e) => fulfillStripeEvent(event, e) });
    if (relayResponse) return relayResponse;

    // The site's own Stripe webhook mount, before handleApi: the exact raw
    // body is verified against STRIPE_WEBHOOK_SECRET first; an unverified
    // event never reaches fulfillStripeEvent, so no entitlement write runs.
    if (new URL(request.url).pathname === STRIPE_WEBHOOK_PATH) return handleStripeWebhook(request, env);

    const { pathname } = new URL(request.url);
    if (pathname === "/api" || pathname.startsWith("/api/")) return handleApi(request, env, ctx);
    const response = await retainedStyle(request, await env.ASSETS.fetch(request), env, ctx);
    const headers = new Headers(response.headers);
    const cacheControl = cacheControlFor(new URL(request.url).pathname, response.status);
    if (cacheControl) headers.set("Cache-Control", cacheControl);
    // The assets layer answers a miss (404) with no Content-Type header at
    // all. Paired with the nosniff header this worker always sets, firefox
    // reports any such script/style miss as `blocked due to MIME type ("")
    // mismatch` — which reads like a serving bug and buried a propagation
    // 404 behind a MIME mystery (run_2873ca24-9c0-infra, 2026-08-12). A body
    // without a declared type is served as plain text, so the block message
    // names an honest type and the 404 stays diagnosable as a 404.
    if (!headers.has("Content-Type")) headers.set("Content-Type", "text/plain; charset=utf-8");
    const preview = env.SHIPSITE_ENVIRONMENT === "preview";
    headers.set("Content-Security-Policy", `base-uri 'self'; object-src 'none'; frame-src 'self' https://www.youtube-nocookie.com; frame-ancestors ${preview ? "https://shipsite.ai https://www.shipsite.ai" : "'none'"}; form-action 'self' https://accounts.google.com https://connect.stripe.com`);
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
    headers.set("X-Content-Type-Options", "nosniff");
    if (!preview) headers.set("X-Frame-Options", "DENY");
    else headers.delete("X-Frame-Options");
    headers.set("Referrer-Policy", referrerPolicyFor(request.url));
    headers.set("Permissions-Policy", "camera=(), microphone=(self), geolocation=()");
    if (env.CF_VERSION_METADATA?.id) headers.set("X-Shipsite-Worker-Version", env.CF_VERSION_METADATA.id);
    const enforceScriptSrc = String(env.CSP_SCRIPT_SRC ?? "").toLowerCase() === "enforce";
    if (enforceScriptSrc && (headers.get("Content-Type") ?? "").toLowerCase().includes("text/html")) {
      const manifest = await loadCspManifest(env, request.url);
      // Unknown paths serve the exported 404 page, so its hashes are the
      // right ones for every 404 response regardless of the requested path.
      const routeKey = response.status === 404 ? "/404" : cspRouteKey(new URL(request.url).pathname);
      const hashes = manifest?.routes?.[routeKey];
      if (Array.isArray(hashes)) {
        const hosts = Array.isArray(manifest.hosts) ? manifest.hosts : [];
        const scriptSrc = ["script-src 'self' 'wasm-unsafe-eval' blob:", ...hosts, ...hashes.map((hash) => `'${hash}'`)].join(" ");
        headers.set("Content-Security-Policy", `${headers.get("Content-Security-Policy")}; ${scriptSrc}; worker-src 'self' blob:`);
      } else if (manifest) {
        console.warn(`csp-route-unmapped:${routeKey} — withholding script-src (fail-open)`);
      }
    }
    const policy = headers.get("Content-Security-Policy") ?? "";
    if (/(^|;)\s*(connect-src|script-src|default-src)\s/i.test(policy) && (headers.get("Content-Type") ?? "").toLowerCase().includes("text/html")) {
      const manifest = await loadCspManifest(env, request.url);
      headers.set("Content-Security-Policy", withMeasurementHosts(policy, Array.isArray(manifest?.hosts) ? manifest.hosts : []));
    }
    const status = permanentRedirectStatus(response.status);
    return new Response(response.body, { status, statusText: status === response.status ? response.statusText : "Permanent Redirect", headers });
  },
};
