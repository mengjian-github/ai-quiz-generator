"use client";

// The owner's analytics tags, loaded on the production build only, from
// lib/site-config.json (key analyticsTags — Shipsite keeps it current; never
// hard-code an id here). The tag ids are public identifiers, not secrets. One
// client component, mounted once per page in components/PageRenderer.tsx's
// <body>: it renders nothing and appends each configured tag to document.head
// in a useEffect, so the preview and every non-production build stay
// measurement-free.
import { useEffect } from "react";
import siteConfig from "@/lib/site-config.json";

type AnalyticsTags = {
  ga4?: string;
  gtm?: string;
  clarity?: string;
  cloudflare?: string;
  plausible?: { src?: string; domain?: string };
};

const tags = (siteConfig as { analyticsTags?: AnalyticsTags }).analyticsTags;

function appendScript(src: string, attrs: Record<string, string> = {}) {
  const script = document.createElement("script");
  script.src = src;
  script.async = true;
  for (const [name, value] of Object.entries(attrs)) script.setAttribute(name, value);
  document.head.appendChild(script);
}

export function AnalyticsTags(): null {
  const enabled = process.env.NEXT_PUBLIC_BUILD_ENV === "production";
  useEffect(() => {
    if (!enabled || !tags) return;
    const w = window as unknown as Record<string, unknown>;
    // Google Analytics 4 (gtag.js)
    if (typeof tags.ga4 === "string" && tags.ga4) {
      w.dataLayer = (w.dataLayer as unknown[]) || [];
      w.gtag = function gtag(this: unknown, ..._args: unknown[]) {
        // eslint-disable-next-line prefer-rest-params
        (w.dataLayer as unknown[]).push(arguments);
      };
      const gtag = w.gtag as (...args: unknown[]) => void;
      gtag("js", new Date());
      gtag("config", tags.ga4);
      appendScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tags.ga4)}`);
    }
    // Google Tag Manager
    if (typeof tags.gtm === "string" && tags.gtm) {
      w.dataLayer = (w.dataLayer as unknown[]) || [];
      (w.dataLayer as unknown[]).push({ "gtm.start": Date.now(), event: "gtm.js" });
      appendScript(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(tags.gtm)}`);
    }
    // Microsoft Clarity
    if (typeof tags.clarity === "string" && tags.clarity) {
      w.clarity =
        (w.clarity as ((...args: unknown[]) => void) | undefined) ||
        function clarity(this: unknown, ..._args: unknown[]) {
          const c = w.clarity as { q?: unknown[] } | undefined;
          if (c) {
            if (!c.q) c.q = [];
            // eslint-disable-next-line prefer-rest-params
            c.q.push(arguments);
          }
        };
      appendScript(`https://www.clarity.ms/tag/${encodeURIComponent(tags.clarity)}`);
    }
    // Cloudflare Web Analytics
    if (typeof tags.cloudflare === "string" && tags.cloudflare) {
      appendScript("https://static.cloudflareinsights.com/beacon.min.js", {
        "data-cf-beacon": JSON.stringify({ token: tags.cloudflare }),
      });
    }
    // Plausible (self-hosted or cloud; src and domain come from the config)
    if (typeof tags.plausible?.src === "string" && tags.plausible.src) {
      appendScript(tags.plausible.src, {
        ...(tags.plausible.domain ? { "data-domain": tags.plausible.domain } : {}),
      });
    }
  }, [enabled]);
  return null;
}
