import { Sections, Prose } from "./ContentBlocks";
import { QuizTool } from "./QuizTool";
import { SiteHeader, SiteFooter, SkipLink } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import type { NativeRouteProps } from "./registry";

// /pdf-quiz-generator/ — the same local quiz tool, framed for the
// "quiz generator from pdf" need. The copy comes verbatim from
// content/pdf-quiz-generator.json; no new tool, sign-in or checkout.
export default function PdfQuizGeneratorPage({ route, content, config }: NativeRouteProps) {
  const strings = uiStringsFor();
  const rest = content.sections.filter((section) => section.id !== "tool");
  const tool = content.sections.find((section) => section.id === "tool");
  return (
    <>
      <SkipLink label="Skip to main content" />
      <SiteHeader config={config} route={route} />
      <main id="main">
        <section className="a-q-hero" aria-labelledby="page-title">
          <h1 id="page-title">{content.h1}</h1>
          <Prose text={content.heroText} />
          <div id="quiz" className="a-q-tool-slot">
            <QuizTool strings={strings} toolId="pdf-quiz" />
          </div>
        </section>
        <div className="a-q-container">
          <div className="a-q-sections">
            {tool ? (
              <section id={tool.id} className="a-q-section" aria-labelledby={`${tool.id}-title`}>
                <h2 id={`${tool.id}-title`}>{tool.title}</h2>
                <Prose text={tool.body} />
              </section>
            ) : null}
            <Sections content={{ ...content, sections: rest }} />
            <section className="a-q-closing">
              <h2>Start with your PDF</h2>
              <p>Everything on this page is free and stays on your device. Paid plans only add AI-drafted questions on top — the details are on the <a href="/pricing/">pricing page</a>.</p>
              <a className="a-q-button a-q-button-primary" href="#quiz">Make a quiz from your PDF</a>
            </section>
          </div>
        </div>
      </main>
      <SiteFooter config={config} route={route} />
    </>
  );
}
