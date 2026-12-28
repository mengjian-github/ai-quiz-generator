import { QuizTool, QuizExampleOutput } from "./QuizTool";
import { Prose, Sections } from "./ContentBlocks";
import { SiteHeader, SiteFooter, SkipLink } from "@/components/site/SiteChrome";
import { Points } from "@/components/Layout";
import { uiStringsFor } from "@/lib/ui-strings";
import type { NativeRouteProps } from "./registry";

export default function PdfQuizGeneratorPage({ route, content, config }: NativeRouteProps) {
  const strings = uiStringsFor();
  const tool = content.sections.find((section) => section.id === "tool");
  const questions = content.sections.find((section) => section.id === "questions");
  const rest = content.sections.filter((section) => !["tool", "questions"].includes(section.id));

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
            <QuizExampleOutput strings={strings} toolId="pdf-quiz" />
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
            {questions ? (
              <section id="questions" className="a-q-section" aria-labelledby="questions-title">
                <h2 id="questions-title">{questions.title}</h2>
                {questions.body && <Prose text={questions.body} />}
                <figure className="a-q-example-figure">
                  <figcaption>Actual output from “Try a sample” · Question 4 · Fill in the blank</figcaption>
                  <div className="quiz-card">
                    <p className="quiz-card-meta"><span>Source excerpt</span></p>
                    <p className="quiz-source"><mark>Jupiter's Great Red Spot is an enormous storm that has lasted for centuries.</mark></p>
                    <p className="quiz-question">Complete the passage: _____ is an enormous storm that has lasted for centuries.</p>
                    <p><strong>Answer:</strong> Jupiter's Great Red Spot</p>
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
