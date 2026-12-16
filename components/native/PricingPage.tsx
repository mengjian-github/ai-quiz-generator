import { Prose, SectionBody, InlineCopy } from "./ContentBlocks";
import { SiteHeader, SiteFooter, SkipLink } from "@/components/site/SiteChrome";
import type { NativeRouteProps } from "./registry";

// Plan cards are written from the approved copy's five plan items; the
// comparison table and FAQ come straight from the content file. Public
// sales are paused (site-config publicSalesAllowed: false), so no checkout
// control is rendered — the cards state what each plan includes.
const PLAN_LIMITS: Record<string, string> = {
  "Free — for trying it and for students": "free",
  "Pro — for a teacher who quizzes every week": "pro",
  "Pro yearly — same plan, billed once a year": "pro-annual",
  "Studio — for departments and exam-season prep": "studio",
  "Studio yearly — the same headroom, cheaper per month": "studio-annual",
};

export default function PricingPage({ route, content, config }: NativeRouteProps) {
  const plans = content.sections[0];
  const rest = content.sections.slice(1);
  const comparison = rest.find((s) => s.table);
  const remaining = rest.filter((s) => !s.table && s.id !== "faq");
  return (
    <>
      <SkipLink label="Skip to main content" />
      <SiteHeader config={config} route={route} />
      <main id="main">
        <div className="a-q-container">
          <section className="a-q-hero" aria-labelledby="page-title">
            <h1 id="page-title">{content.h1}</h1>
            <Prose text={content.heroText} />
          </section>
          {/* The same 56px section rhythm as every other page (one token, .a-q-sections). */}
          <div className="a-q-sections">
            <section id="plans" className="a-q-section" aria-labelledby="plans-title">
              <h2 id="plans-title">{plans.title}</h2>
              <Prose text={plans.body ?? ""} />
              <div className="a-q-plans">
                {plans.items?.map((item) => (
                  <article key={item.title} className="a-q-plan-card" data-plan={PLAN_LIMITS[item.title] ?? undefined}>
                    <h3>{item.title.split(" — ")[0]}</h3>
                    <p className="a-q-plan-for">{item.title.split(" — ").slice(1).join(" — ")}</p>
                    <Prose text={item.body ?? ""} className="a-q-plan-body" />
                  </article>
                ))}
              </div>
              <p className="a-q-muted">Sales are not open yet. When checkout goes live, every plan on this page buys exactly the price written here. Questions in the meantime? The <a href="/contact/">contact form</a> reaches us.</p>
            </section>
            {comparison ? <SectionBody section={comparison} /> : null}
            {remaining.map((section) => <SectionBody key={section.id} section={section} />)}
            <section id="faq" className="a-q-section" aria-labelledby="faq-title">
              <h2 id="faq-title">Billing questions</h2>
              {content.faq?.length ? (
                <dl className="a-q-faq-list">
                  {content.faq.map((item) => (
                    <div key={item.question}>
                      <dt>{item.question}</dt>
                      <dd><InlineCopy text={item.answer} /></dd>
                    </div>
                  ))}
                </dl>
              ) : null}
            </section>
            <section className="a-q-closing">
              <h2>Start with the free quiz maker</h2>
              <p>The whole local loop costs nothing and needs no account — every paid plan is only about the AI drafts on top of it.</p>
              <a className="a-q-button a-q-button-primary" href="/">Open the quiz generator</a>
              <p>Have a PDF instead of pasted notes? The <a href="/pdf-quiz-generator/">PDF quiz generator</a> makes the same quiz straight from the file.</p>
            </section>
          </div>
        </div>
      </main>
      <SiteFooter config={config} route={route} />
    </>
  );
}
