"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import type { SiteConfig } from "@/lib/site-config";
import { uiStringsFor } from "@/lib/ui-strings";
import { AccountArea, useAccount } from "@/components/AccountArea";

export type ChromeProps = {
  config: SiteConfig;
  route: { path: string };
  locale?: { language?: string };
  currentPath?: string;
};

export function SkipLink({ label }: { label: string }) {
  return <a className="a-q-skip-link" href="#main">{label}</a>;
}

function Brand({ config }: { config: SiteConfig }) {
  return <a className="a-q-brand" href={config.routes[0]?.path ?? "/"} aria-label={`${config.brandName} home`}>
    {config.brandLogo
      ? <img src={config.brandLogo} alt="" width={36} height={36} />
      : <span className="a-q-brand-mark" aria-hidden="true">Q?</span>}
    <span>{config.brandName}</span>
  </a>;
}

export function SiteHeader({ config, route, locale, currentPath }: ChromeProps) {
  // aria-current must not depend on each page passing currentPath.
  const pathname = usePathname() ?? route.path;
  // Links carry trailing slashes; usePathname does not.
  const rawPath = currentPath ?? pathname;
  const path = rawPath && rawPath !== "/" ? rawPath.replace(/\/?$/, "/") : rawPath;
  const [open, setOpen] = useState(false);
  const head = useRef<HTMLElement>(null);
  useEffect(() => {
    const bar = head.current;
    const trigger = bar?.querySelector<HTMLButtonElement>(".a-q-menu-button");
    if (!bar || !trigger) return;
    const narrow = window.matchMedia("(max-width: 1100px)");
    const reset = () => {
      setOpen(false);
    };
    const outside = (event: Event) => {
      const node = event.target;
      if (!(node instanceof Node)) return;
      if (!trigger.contains(node) && !bar.querySelector("#site-menu")?.contains(node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open]")) return;
      if (trigger.getAttribute("aria-expanded") !== "true") return;
      setOpen(false);
      trigger.focus({ preventScroll: true });
    };
    narrow.addEventListener("change", reset);
    document.addEventListener("focusin", outside);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      narrow.removeEventListener("change", reset);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, []);
  const t = uiStringsFor(locale?.language);
  const quizHref = route.path === "/" ? "#quiz" : "/#quiz";
  const account = useAccount();
  return <header ref={head} className="a-q-site-header">
    <div className="a-q-header-inner">
      <Brand config={config} />
      <nav className="a-q-desktop-nav" aria-label={t.common.navigation}>{config.nav.map((item) => <a key={item.href} href={item.href} aria-current={item.href === path ? "page" : undefined}>{item.label}</a>)}</nav>
      <div className="a-q-header-action"><a className="a-q-button a-q-button-primary a-q-button-small" href={quizHref}>{t.tool.makeQuiz}</a></div>
      <div className="a-q-wide-account"><AccountArea className="a-q-account-area" /></div>
      <div className="a-q-narrow-account"><AccountArea className="a-q-account-narrow" /></div>
      <button className="a-q-menu-button" type="button" aria-expanded={open} aria-controls="site-menu" aria-label={open ? t.common.closeMenu : t.common.menu} onClick={() => setOpen((value) => !value)}>
        <span aria-hidden="true" /><span aria-hidden="true" /><span aria-hidden="true" />
      </button>
    </div>
    {open ? <div className="a-q-mobile-menu" id="site-menu">
      <nav aria-label={t.common.navigation}>{config.nav.map((item) => <a key={item.href} href={item.href} aria-current={item.href === path ? "page" : undefined} onClick={() => setOpen(false)}>{item.label}</a>)}</nav>
      {account.status === "signed-in" ? <AccountArea layout="list" /> : null}
      <a href="/api/pay/portal" onClick={() => setOpen(false)}>Manage subscription</a>
    </div> : null}
  </header>;
}

export function SiteFooter({ config, locale }: ChromeProps) {
  const t = uiStringsFor(locale?.language);
  return <footer className="a-q-site-footer">
    <div className="a-q-footer-grid">
      <div className="a-q-footer-brand"><Brand config={config} /><p>{config.footerNote}</p><a href={`mailto:${config.contactEmail}`}>{config.contactEmail}</a></div>
      <div className="a-q-footer-groups">{(config.footerGroups ?? []).map((group) => <div key={group.title} className="a-q-footer-group"><h2>{group.title}</h2><ul>{group.links.map((link) => <li key={link.href}><a href={link.href}>{link.label}</a></li>)}</ul></div>)}</div>
    </div>
    <div className="a-q-footer-bottom"><div><span>© {new Date().getFullYear()} {config.brandName}</span><a href="https://shipsite.ai" rel="noopener noreferrer">{t.common.builtWith}</a></div></div>
  </footer>;
}
