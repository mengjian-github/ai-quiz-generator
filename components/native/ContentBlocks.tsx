import type { ReactNode } from "react";
import { Faq, Points, Section } from "@/components/Layout";
import type { PageContent, PageSection } from "@/lib/content";

export function InlineCopy({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g).filter(Boolean);
  return <>{parts.map((part, index) => {
    if (part.startsWith("**")) return <strong key={index}>{part.slice(2, -2)}</strong>;
    const link = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (link) return <a key={index} href={link[2]}>{link[1]}</a>;
    return <span key={index}>{part}</span>;
  })}</>;
}

export function Prose({ text, className = "" }: { text: string; className?: string }) {
  return <div className={`a-q-prose ${className}`}>
    {text.split(/\n\s*\n/).map((paragraph, index) => <p key={index}><InlineCopy text={paragraph} /></p>)}
  </div>;
}

/** Sections that carry a picture of their own: the picture stays beside the prose, so they are not a column of text alone. */
const ILLUSTRATED = new Set(["workflow", "who-runs-it"]);

export function SectionBody({ section }: { section: PageSection }) {
  const wide = Boolean(section.items?.length || section.steps?.length || section.table || ILLUSTRATED.has(section.id));
  if (section.body && !wide) {
    // A section that is text alone: the kit's Section sets it in an 80ch column centred in the container (and, on a
    // long read, puts the page's index beside it), so no half of the screen beside the prose is left empty.
    return <Section id={section.id} title={section.title} className="a-q-section">
      {section.body.split(/\n\s*\n/).map((paragraph, index) => <p key={index}><InlineCopy text={paragraph} /></p>)}
    </Section>;
  }
  return <section id={section.id} className="a-q-section" aria-labelledby={`${section.id}-title`}>
    <h2 id={`${section.id}-title`}>{section.title}</h2>
    {section.id === "workflow" && <img src="/images/printed-quiz-sheets.png" alt="Printed quiz sheets" loading="lazy" />}
    {section.id === "who-runs-it" && <img src="/images/marking-desk.png" alt="Quiz papers on a marking desk" loading="lazy" />}
    {section.body && <Prose text={section.body} />}
    {section.items?.length ? <Points items={section.items.map(item => ({ title: item.title, text: item.body }))} /> : null}
    {section.steps?.length ? <ol className="a-q-steps">{section.steps.map((step, index) => <li key={step.title}>
      <span className="a-q-step-number" aria-hidden="true">{index + 1}</span><div><h3>{step.title}</h3><p><InlineCopy text={step.body} /></p></div>
    </li>)}</ol> : null}
    {section.table ? <div className="ss-scroll a-q-table-wrap">
      <table>
        {section.table.caption ? <caption>{section.table.caption}</caption> : null}
        <thead><tr>{section.table.columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
        <tbody>{section.table.rows.map((row, index) => <tr key={index}>{row.cells.map((cell, cellIndex) => cellIndex === 0 ? <th key={cellIndex} scope="row"><InlineCopy text={cell} /></th> : <td key={cellIndex} data-column={section.table?.columns[cellIndex]}><InlineCopy text={cell} /></td>)}</tr>)}</tbody>
      </table>
      {section.table.lastCheckedAt ? <p className="a-q-checked">Data last checked <time dateTime={section.table.lastCheckedAt}>{section.table.lastCheckedAt}</time>.</p> : null}
    </div> : null}
  </section>;
}

export function Sections({ content, faq = content.faq, faqLabel = "Questions people ask", pairs = [] }: { content: PageContent; pairs?: string[]; faq?: { question: string; answer: string }[]; faqLabel?: string }): ReactNode {
  function renderSection(section: PageSection) {
    return section.id === "faq" && faq?.length ? <section key={section.id} id="faq" className="a-q-section" aria-labelledby="faq-title"><h2 id="faq-title">{section.title}</h2><Prose text={section.body} /><Faq items={faq} /></section> : <SectionBody key={section.id} section={section} />;
  }
  return <div className="a-q-sections">
    {content.sections.map((section, i, sections) => {
      if (i && pairs.includes(sections[i - 1].id)) return null;
      if (pairs.includes(section.id) && sections[i + 1]) return (
        <article key={section.id} className="ss-grid">
          {renderSection(section)}
          {renderSection(sections[i + 1])}
        </article>
      );
      return renderSection(section);
    })}
    {faq?.length && !content.sections.some(section => section.id === "faq") ? <section id="faq" className="a-q-section" aria-labelledby="faq-title">
      <h2 id="faq-title">{faqLabel}</h2>
      <Faq items={faq} />
    </section> : null}
  </div>;
}

export function PageLinks({ content }: { content: PageContent }) {
  return <details className="a-q-page-index">
    <summary>On this page <span>{content.sections.length} topics</span></summary>
    <nav aria-label="On this page"><ol>{content.sections.map((section) => <li key={section.id}><a href={`#${section.id}`}>{section.title}</a></li>)}</ol></nav>
  </details>;
}
