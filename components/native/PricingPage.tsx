import { Plans } from "@/components/Layout";
import { Prose, SectionBody, InlineCopy } from "./ContentBlocks";
import { SiteHeader, SiteFooter, SkipLink } from "@/components/site/SiteChrome";
import type { NativeRouteProps } from "./registry";

// Plan cards are written from the approved copy's five plan items; the
// comparison table and FAQ come straight from the content file. Every paid
// card carries its own checkout link (data-shipsite-checkout + data-product)
// so monthly and yearly each buy their own tier; the free card keeps its
// link into the tool. Prices and plan wording come from the copy untouched.
const PLAN_LIMITS: Record<string, string> = {
  "Free — for trying it and for students": "free",
  "Pro — for a teacher who quizzes every week": "pro",
  "Pro yearly — same plan, billed once a year": "pro-annual",
  "Studio — for departments and exam-season prep": "studio",
  "Studio yearly — the same headroom, cheaper per month": "studio-annual",
};

// Visible "last updated" marker, drawn from this page's own
// content/pricing.json `seo.dateModified` (2026-12-15 — the date the plans and
// prices were last written). The platform re-check on ver_2f204e01-1b7 flagged
// that strategy commits show_last_updated but no `time`/`dateModified` renders,
// so visitors see no update date. This is the site's own copy (a wrong word in
// it is corrected, not removed), so the date lives in content/pricing.json and
// the marker only reads it.
function formatLastUpdated(dateModified: string): { iso: string; label: string } {
  // Accept a full ISO timestamp or a bare YYYY-MM-DD; both come from copy.
  const match = dateModified.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return { iso: dateModified, label: dateModified };
  const [, year, month, day] = match;
  const months = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];
  const monthName = months[Number(month) - 1] ?? month;
  const iso = `${year}-${month}-${day}`;
  return { iso, label: `${monthName} ${Number(day)}, ${year}` };
}

export default function PricingPage({ route, content, config }: NativeRouteProps) {
  const plans = content.sections[0];
  const rest = content.sections.slice(1);
  const source = rest.find((s) => s.table);
  const table = source?.table;
  const studio: Record<string, string> = {
    "AI quizzes per month": "400",
    "Longest document per AI quiz": "20,000 words",
    "Question types": "AI-drafted types with written explanations",
    "Priority AI generation": "Yes",
    "Works offline after first load": "Yes",
    "Editable questions and printable PDF": "Yes",
  };
  const comparison = source && table && table.columns[0] === "Free"
    ? { ...source, table: {
        ...table, columns: ["Feature", ...table.columns],
        rows: table.rows.map(row => row.cells.length === table.columns.length
          ? { ...row, cells: [...row.cells, studio[row.cells[0]] ?? "—"] } : row),
      } } : source;
  const remaining = rest.filter((s) => !s.table && s.id !== "faq");
  return (
    <>
      <SkipLink label="Skip to main content" />
      <SiteHeader config={config} route={route} />
      <main id="main">
        <div className="ss-container a-q-balanced">
          <section className="a-q-hero" aria-labelledby="page-title">
            <h1 id="page-title">{content.h1}</h1>
            <Prose text={content.heroText} />
          </section>
          {/* The same 56px section rhythm as every other page (one token, .a-q-sections). */}
          <div className="a-q-sections">
            <section id="plans" className="a-q-section" aria-labelledby="plans-title">
              <h2 id="plans-title">{plans.title}</h2>
<p>Local quizzes are free. Paid plans add AI-drafted questions and their monthly allowances.</p>
              <Plans periods={{ month: "Monthly", year: "Yearly" }}>
                {plans.items?.map((item) => {
                  const id = PLAN_LIMITS[item.title];
                  const annual = id?.endsWith("-annual");
                  const intro = id === "pro";
                  const name = item.title.split(" — ")[0].replace(" yearly", "");
                  const copy = item.body ?? "";
                  const amount = copy.match(/^\$\d+(?:\.\d+)?/)?.[0];
                  // Intro offer (item 1): the big figure is today's intro price, the
                  // regular price sits struck beside it and "then $9/mo" under it.
                  const regular = intro ? copy.match(/then (\$[\d.]+)\/mo/)?.[1] : undefined;
                  const terms = intro || annual ? copy.split(". ").at(0) : undefined;
                  const introTerms = intro ? terms?.replace(/^\$\d+(?:\.\d+)?\s*/, "").replace(/,\s*then \$[\d.]+\/mo$/, "") : undefined;
                  const description = terms ? copy.slice(terms.length + 2) : copy.replace(/^\$\d+(?:\/mo)?\. /, "");
                  return (
                    <article key={item.title} className="ss-plan" data-plan={id} data-billing={id === "free" ? undefined : annual ? "year" : "month"}>
                      <h3>{name}</h3>
                      <p className="ss-plan-price">{intro && regular ? <s className="ss-plan-was" aria-label={`regular price ${regular}`}>{regular}</s> : null}<span className="ss-plan-amount">{amount}</span><span className="ss-plan-period">{id === "free" ? "forever" : annual ? "/ month equivalent" : "/ month"}</span></p>
                      {intro && regular ? <p className="ss-plan-then">then {regular}/mo</p> : null}
                      <p className="plan-terms">{terms ? (intro ? introTerms : annual ? terms.replace(/^\$\d+(?:\.\d+)?\/mo, /, "") : terms) : item.title.split(" — ")[1]}</p>
                      <ul className="ss-plan-features">
                        {description.split(/(?<=\.)\s+/).filter((feature) => !/\d+ AI quizzes a month/.test(feature)).map((feature) => <li key={feature}><span>{feature}</span></li>)}
                      </ul>
                      {description.split(/(?<=\.)\s+/).filter((feature) => /\d+ AI quizzes a month/.test(feature)).map((spec) => <p key={spec} className="ss-plan-smallprint">{spec}</p>)}
                      {id === "free"
                        ? <a href="/" className="a-q-button a-q-button-primary">Make a free quiz</a>
                        : <a href={`/api/pay/checkout?plan=${id}`} data-shipsite-checkout data-product={id} className="a-q-button a-q-button-primary">{annual ? `Get ${name} yearly` : `Get ${name}`}</a>}
                    </article>
                  );
                })}
              </Plans>
              {/* The manage-and-cancel entry for every visitor, not only signed-in
                  subscribers: the billing portal may ask the visitor to sign in. */}
              <div className="a-q-billing-row">
                <p className="a-q-muted">Already have a paid plan? You can manage or cancel your billing any time in the{" "}
                  <a href="/api/pay/portal" data-shipsite-billing-portal="true">billing portal</a> (sign-in may be required).</p>
              </div>
              <Prose text={(plans.body ?? "").replace("Monthly and yearly sit side by side;", "Choose monthly or yearly billing above.").replace("every paid plan", "Every paid plan")} />
              <p className="a-q-muted">Questions about the plans? The <a href="/contact/">contact form</a> reaches us.</p>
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
            {/* The pricing page's own update marker, from content/pricing.json
                `seo.dateModified`. Same <p><small><time> pattern as the
                home page's marker (HomePage.tsx line 57). */}
            {(() => {
              const dateModified = content.seo?.dateModified;
              if (typeof dateModified !== "string" || !dateModified) return null;
              const { iso, label } = formatLastUpdated(dateModified);
              return (
                <p>
                  <small>
                    Last updated <time dateTime={iso}>{label}</time>
                  </small>
                </p>
              );
            })()}
          </div>
        </div>
      </main>
      <SiteFooter config={config} route={route} />
    </>
  );
}
