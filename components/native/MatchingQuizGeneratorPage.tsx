import { MatchingQuizTool, MatchingWorkedExample } from "./MatchingQuizTool";
import { Prose, Sections } from "./ContentBlocks";
import { SiteHeader, SiteFooter, SkipLink } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import type { NativeRouteProps } from "./registry";

export default function MatchingQuizGeneratorPage({ route, content, config }: NativeRouteProps) {
  const strings = uiStringsFor();
  const tool = content.sections.find((section) => section.id === "tool");
  const worked = content.sections.find((section) => section.id === "worked-example");
  const rest = content.sections.filter((section) => !["tool", "worked-example"].includes(section.id));

  return (
    <>
      <SkipLink label="Skip to main content" />
      <SiteHeader config={config} route={route} />
      <main id="main">
        <section className="a-q-hero" aria-labelledby="page-title">
          <h1 id="page-title">{content.h1}</h1>
          <Prose text={content.heroText} />
          <div id="quiz" className="a-q-tool-slot">
            <MatchingQuizTool strings={strings} toolId="matching-quiz" />
          </div>
        </section>
        <div className="a-q-container">
          <div className="a-q-sections">
            {tool ? (
              <section id="tool" className="a-q-section" aria-labelledby="tool-title">
                <h2 id="tool-title">{tool.title}</h2>
                {tool.body && <Prose text={tool.body} />}
              </section>
            ) : null}
            {worked ? (
              <section id="worked-example" className="a-q-section" aria-labelledby="worked-example-title">
                <h2 id="worked-example-title">{worked.title}</h2>
                {worked.body && <Prose text={worked.body} />}
                <MatchingWorkedExample toolId="matching-quiz" />
              </section>
            ) : null}
            <Sections content={{ ...content, sections: rest }} />
            <section className="a-q-closing">
              <h2>Start with your notes</h2>
              <p>Paste note lines written as “Term: definition” and check each answer against its source sentence. Want a different question type for the same notes? The <a href="/">AI quiz generator</a> makes cloze and definition questions, and the <a href="/fill-in-the-blank-quiz-generator/">fill in the blank quiz generator</a> is preset for cloze sentences.</p>
              <a className="a-q-button a-q-button-primary" href="#quiz">Paste your notes or try the sample</a>
            </section>
          </div>
        </div>
      </main>
      <SiteFooter config={config} route={route} />
    </>
  );
}
