import type { ReactNode } from "react";
import { Faq, Points } from "@/components/Layout";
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
    {text.split(/\n\s*\n/).map((paragraph, index) => {
      const lines = paragraph.split(/\n/).map(line => line.trim()).filter(Boolean);
      // One long block of text is read less; a paragraph broken into short
      // lines becomes a scannable list instead, with every line kept whole.
      // \n\n stays a paragraph break; single \n inside a paragraph is the list break.
      if (lines.length > 1) return <ul key={index} className="a-q-prose-list">{lines.map(line => <li key={line}><InlineCopy text={line.replace(/^\s*[-*]\s+/, "")} /></li>)}</ul>;
      return <p key={index}><InlineCopy text={lines.join(" ")} /></p>;
    })}
  </div>;
}

export function SectionBody({ section }: { section: PageSection }) {
  return <section id={section.id} className="a-q-section" aria-labelledby={`${section.id}-title`}>
    <h2 id={`${section.id}-title`}>{section.title}</h2>
    {section.id === "workflow" && <img src="/images/printed-quiz-sheets.png" alt="Printed quiz sheets" loading="lazy" />}
    {section.id === "who-runs-it" && <img src="/images/marking-desk.png" alt="Quiz papers on a marking desk" loading="lazy" />}
    {section.body && <Prose text={section.body} />}
    {section.items?.length ? <Points items={section.items.map(item => ({ title: item.title, text: item.body }))} /> : null}
    {section.steps?.length ? <div className="a-q-steps">{section.steps.map((step, index) => <div key={step.title} className="a-q-step">
      {/* Each step is a heading plus its own short-line list so it scans item by item. */}
      <span className="a-q-step-number" aria-hidden="true">{index + 1}</span><div><h3>{step.title}</h3><Prose text={step.body} /></div>
    </div>)}</div> : null}
    {section.table ? <div className={`ss-scroll a-q-table-wrap${section.table.columns.length === 2 ? " a-q-table-two" : ""}`}>
      {/* The roles stay when a narrow two-column table lays its parts out as blocks. */}
      <table role="table">
        {section.table.caption ? <caption>{section.table.caption}</caption> : null}
        <thead role="rowgroup"><tr role="row">{section.table.columns.map((column) => <th key={column} scope="col" role="columnheader">{column}</th>)}</tr></thead>
        <tbody role="rowgroup">{section.table.rows.map((row, index) => <tr key={index} role="row">{row.cells.map((cell, cellIndex) => cellIndex === 0 ? <th key={cellIndex} scope="row" role="rowheader"><InlineCopy text={cell} /></th> : <td key={cellIndex} role="cell" data-column={section.table?.columns[cellIndex]}><InlineCopy text={cell} /></td>)}</tr>)}</tbody>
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
