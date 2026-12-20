import { Sections, Prose } from "./ContentBlocks";
import { SiteHeader, SiteFooter, SkipLink } from "@/components/site/SiteChrome";
import type { NativeRouteProps } from "./registry";

function LegalShell({ route, content, config }: NativeRouteProps) {
  return (
    <>
      <SkipLink label="Skip to main content" />
      <SiteHeader config={config} route={route} />
      <main id="main">
        <section className="a-q-hero a-q-narrow" aria-labelledby="page-title">
          <h1 id="page-title">{content.h1}</h1>
          <Prose text={content.heroText} />
        </section>
        <div className="a-q-container a-q-legal">
          <div className={route.path === "/privacy/" ? "ss-container" : undefined}>
            <Sections content={content} faq={content.faq} />
          </div>
          <p>Contact: <a href={`mailto:${config.contactEmail}`}>{config.contactEmail}</a></p>
        </div>
      </main>
      <SiteFooter config={config} route={route} />
    </>
  );
}

export function PrivacyPage(props: NativeRouteProps) { return <LegalShell {...props} />; }
export function TermsPage(props: NativeRouteProps) { return <LegalShell {...props} />; }
export function RefundsPage(props: NativeRouteProps) { return <LegalShell {...props} />; }
export function CookiesPage(props: NativeRouteProps) { return <LegalShell {...props} />; }
export function RefundPage(props: NativeRouteProps) { return <LegalShell {...props} />; }
