import { QuizTool, QuizExampleOutput } from "./QuizTool";
import { SAMPLE } from "@/lib/quiz-sample";
import { Prose, Sections, SectionBody } from "./ContentBlocks";
import { generateQuiz } from "@/lib/quiz-engine";
import { SiteHeader, SiteFooter, SkipLink } from "@/components/site/SiteChrome";
import { Points } from "@/components/Layout";
import { uiStringsFor } from "@/lib/ui-strings";
import type { NativeRouteProps } from "./registry";

export default function PdfQuizGeneratorPage({ route, content, config }: NativeRouteProps) {
  const strings = uiStringsFor();
  const tool = content.sections.find((section) => section.id === "tool");
  const questions = content.sections.find((section) => section.id === "questions");
  const howTo = content.sections.find((section) => section.id === "pdf-to-quiz-steps");
  const workedExample = content.sections.find((section) => section.id === "worked-example");
  const rest = content.sections.filter((section) => !["pdf-to-quiz-steps", "worked-example", "tool", "questions"].includes(section.id));
  // The worked example is the tool's own output for the sample text, computed with the same engine the tool runs.
  const sampleQuestion = generateQuiz(SAMPLE, 8).questions[2];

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
            <QuizExampleOutput strings={strings} toolId="pdf-quiz" exampleIndex={3} />
          </div>
        </section>
        <div className="a-q-container">
          <div className="a-q-sections">
            {howTo ? <SectionBody section={howTo} /> : null}
            {workedExample ? (
              <section id="worked-example" className="a-q-section" aria-labelledby="worked-example-title">
                <h2 id="worked-example-title">{workedExample.title}</h2>
                {workedExample.body && <Prose text={workedExample.body} />}
                <figure className="a-q-example-figure">
                  <figcaption>Actual output from “Try a sample” · Question 3 of 8 · {strings.tool.typeCloze}</figcaption>
                  <div className="quiz-card">
                    <p className="quiz-card-meta"><span>Source excerpt</span></p>
                    <p className="quiz-source"><mark>{sampleQuestion.source}</mark></p>
                    <p className="quiz-question">{sampleQuestion.prompt}</p>
                    <p><strong>Answer:</strong> {sampleQuestion.answer}</p>
                  </div>
                </figure>
              </section>
            ) : null}
            {tool ? (
              <section id="tool" className="a-q-section" aria-labelledby="tool-title">
                <h2 id="tool-title">{tool.title}</h2>
                {tool.body && <Prose text={tool.body} />}
              </section>
            ) : null}
            {questions ? (
              <section id="questions" className="a-q-section" aria-labelledby="questions-title">
                <h2 id="questions-title">{questions.title}</h2>
                {questions.body && <Prose text={questions.body} />}
                <figure className="a-q-example-figure">
                  <figcaption>Actual output from “Try a sample” · Question 1 · Term and definition</figcaption>
                  <div className="quiz-card">
                    <p className="quiz-card-meta"><span>Source excerpt</span></p>
                    <p className="quiz-source"><mark>The planet Jupiter is the largest planet in our solar system.</mark></p>
                    <p className="quiz-question">Which term matches this definition? the largest planet in our solar system</p>
                    <p><strong>Answer:</strong> Jupiter</p>
                  </div>
                </figure>
                {questions.items?.length ? <Points items={questions.items.map((item) => ({ title: item.title, text: item.body }))} /> : null}
              </section>
            ) : null}
            <Sections content={{ ...content, sections: rest }} />
            <p>For file support, see the <a href="https://developer.mozilla.org/en-US/docs/Web/HTML/Element/input/file" target="_blank" rel="noopener noreferrer">MDN documentation</a>. Answers are never final until you check them. If your source is a glossary instead of prose, the <a href="/vocabulary-quiz-generator/">Vocabulary Quiz Generator</a> is preset for Term: definition lists, and the <a href="/fill-in-the-blank-quiz-generator/">Fill in the Blank Quiz Generator</a> is preset for cloze questions with answers and source excerpts.</p>
            <section className="a-q-closing">
              <h2>Start with your PDF</h2>
              <p>Everything on this page is free and stays on your device.</p>
              <a className="a-q-button a-q-button-primary" href="#quiz">Choose a PDF or try the sample</a>
            </section>
          </div>
        </div>
      </main>
      <SiteFooter config={config} route={route} />
    </>
  );
}
