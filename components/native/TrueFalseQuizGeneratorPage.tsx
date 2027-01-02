import { TrueFalseTool, TrueFalseWorkedExample } from "./TrueFalseTool";
import { Prose, Sections } from "./ContentBlocks";
import { SiteHeader, SiteFooter, SkipLink } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import type { NativeRouteProps } from "./registry";

export default function TrueFalseQuizGeneratorPage({ route, content, config }: NativeRouteProps) {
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
            <TrueFalseTool strings={strings} toolId="true-false-quiz" />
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
                <TrueFalseWorkedExample toolId="true-false-quiz" />
              </section>
            ) : null}
            <Sections content={{ ...content, sections: rest }} />
            <section className="a-q-closing">
              <h2>Start with your notes</h2>
              <p>Paste a paragraph of your own and judge the statements it makes. Want a different question type for the same text? The <a href="/">AI quiz generator</a> makes cloze and term-definition questions, the <a href="/fill-in-the-blank-quiz-generator/">fill in the blank quiz generator</a> is preset for cloze sentences, and the <a href="/new-page/">matching quiz generator</a> turns term-definition pairs into a matching quiz.</p>
              <a className="a-q-button a-q-button-primary" href="#quiz">Paste your notes or try the sample</a>
            </section>
          </div>
        </div>
      </main>
      <SiteFooter config={config} route={route} />
    </>
  );
}
