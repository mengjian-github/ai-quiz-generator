import { QuizTool, QuizExampleOutput } from "./QuizTool";
import { Prose, Sections } from "./ContentBlocks";
import { SiteHeader, SiteFooter, SkipLink } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import type { NativeRouteProps } from "./registry";

export default function FillInTheBlankQuizGeneratorPage({ route, content, config }: NativeRouteProps) {
  const strings = uiStringsFor();
  const tool = content.sections.find((section) => section.id === "tool");
  const rest = content.sections.filter((section) => section.id !== "tool");

  return (
    <>
      <SkipLink label="Skip to main content" />
      <SiteHeader config={config} route={route} />
      <main id="main">
        <section className="a-q-hero" aria-labelledby="page-title">
          <h1 id="page-title">{content.h1}</h1>
          <Prose text={content.heroText} />
          <div id="quiz" className="a-q-tool-slot">
            <QuizTool strings={strings} toolId="cloze-quiz" clozePreset />
            <QuizExampleOutput strings={strings} toolId="cloze-quiz" cloze />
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
            <Sections content={{ ...content, sections: rest }} />
            <section className="a-q-closing">
              <h2>Make your first fill-in-the-blank quiz</h2>
              <p>Everything on this page is free and stays on your device. Working from a PDF or a term list instead? The <a href="/pdf-quiz-generator/">PDF quiz generator</a> and the <a href="/vocabulary-quiz-generator/">Vocabulary Quiz Generator</a> cover those routes. Pairing terms with definitions? Try the <a href="/new-page/">matching quiz generator</a>.</p>
              <a className="a-q-button a-q-button-primary" href="#quiz">Paste your notes or try the sample</a>
            </section>
          </div>
        </div>
      </main>
      <SiteFooter config={config} route={route} />
    </>
  );
}
