import { generateQuiz } from "@/lib/quiz-engine";
import { QuizTool, SampleLink, QuizExampleOutput } from "./QuizTool";
import { Sections, Prose, PageLinks } from "./ContentBlocks";
import { SiteHeader, SiteFooter, SkipLink } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import type { NativeRouteProps } from "./registry";

export default function HomePage({ route, content, config }: NativeRouteProps) {
  const strings = uiStringsFor();
  const source = "The green pigment chlorophyll absorbs light energy in plant cells.";
  const [example] = generateQuiz(source, 1).questions;
  const [before, after] = example.prompt.split("_____");
  return (
    <>
      <SkipLink label="Skip to main content" />
      <SiteHeader config={config} route={route} />
      <main id="main">
        <section className="a-q-hero" aria-labelledby="page-title">
          <h1 id="page-title">{content.h1}</h1>
          <div className="a-q-tool-slot">
            <QuizTool strings={strings} />
            <QuizExampleOutput strings={strings} />
          </div>
        </section>
        <section className="a-q-hero-intro" aria-label="Quiz example">
            <Prose text={content.heroText} />
            <p className="a-q-hero-links">
              {content.ctas.map((cta) => (
                cta.primary && cta.href === "/" ? <SampleLink key={cta.href} label={cta.label} /> : <a key={cta.href} href={cta.href}>{cta.label}</a>
              ))}
            </p>
            <figure className="a-q-example-figure">
              <figcaption><h2>Try one question offline</h2></figcaption>
              <div className="quiz-card">
                <p>Paste this English sentence into the offline quiz maker above. After the page loads, you can disconnect and generate the same question without AI.</p>
                <h3>Source sentence</h3>
                <p>{source}</p>
                <h3>Fill in the blank</h3>
                <p>{before}<strong aria-label="blank">_____</strong>{after}</p>
                <details>
                  <summary style={{ cursor: "pointer" }}><strong>Check the answer</strong></summary>
                  <p>{example.answer}</p>
                </details>
                <p>Rule-based questions keep the source wording: check each one against the exact text before printing.</p>
                <p>If you’re looking for an AI quiz generator for students, try covering the source sentence first. Say the missing word aloud, then check your answer. See <a href="https://www.retrievalpractice.org/why-it-works">why this works</a> and how to use <a href="https://www.learningscientists.org/blog/2016/6/23-1">retrieval practice</a>.</p>
              </div>
            </figure>
        </section>
        <div className="a-q-container">
          <PageLinks content={content} />
          <p>Using AI Quiz Generator for revision? Turn questions you missed into a study list by noting the answers as you grade your quiz.</p>
          <Sections content={content} pairs={["offline-works", "for-teachers", "limitations"]} />
          <section className="a-q-closing">
            <h2>Make a quiz from your own notes</h2>
            <p>Paste a lesson or drop a file, and the first questions are on screen in seconds — nothing leaves your device.</p>
            <a className="a-q-button a-q-button-primary" href="#quiz">Add your notes and make the quiz</a>
          </section>
          <p><small>Last updated <time dateTime="2026-12-20">December 20, 2026</time></small></p>
        </div>
      </main>
      <SiteFooter config={config} route={{ path: "/" }} />
    </>
  );
}
