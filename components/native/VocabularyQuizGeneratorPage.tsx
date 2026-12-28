import { QuizTool, QuizExampleOutput } from "./QuizTool";
import { Prose, Sections } from "./ContentBlocks";
import { SiteHeader, SiteFooter, SkipLink } from "@/components/site/SiteChrome";
import { Points } from "@/components/Layout";
import { uiStringsFor } from "@/lib/ui-strings";
import type { NativeRouteProps } from "./registry";

const VOCAB_SAMPLE = `Photosynthesis: the process by which green plants turn sunlight, water and carbon dioxide into food.
Mitochondrion: the organelle that releases energy from glucose during respiration.
Osmosis: the movement of water across a membrane from a dilute solution to a concentrated one.
Enzyme: a protein that speeds up a chemical reaction inside a living organism.
Chlorophyll: the green pigment that absorbs light energy for photosynthesis.
Diffusion: the spreading of particles from an area of high concentration to low concentration.
Xylem: the plant tissue that carries water and dissolved minerals from the roots upward.
Antibody: a protein made by white blood cells that binds to a specific antigen.`;

export default function VocabularyQuizGeneratorPage({ route, content, config }: NativeRouteProps) {
  const strings = uiStringsFor();
  const tool = content.sections.find((section) => section.id === "tool");
  const sample = content.sections.find((section) => section.id === "ready-term-list");
  const rest = content.sections.filter((section) => !["tool", "ready-term-list"].includes(section.id));

  return (
    <>
      <SkipLink label="Skip to main content" />
      <SiteHeader config={config} route={route} />
      <main id="main">
        <section className="a-q-hero" aria-labelledby="page-title">
          <h1 id="page-title">{content.h1}</h1>
          <Prose text={content.heroText} />
          <div id="quiz" className="a-q-tool-slot">
            <QuizTool strings={strings} toolId="vocabulary-quiz" sample={VOCAB_SAMPLE} />
            <QuizExampleOutput strings={strings} toolId="vocabulary-quiz" sample={VOCAB_SAMPLE} />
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
            {sample ? (
              <section id="ready-term-list" className="a-q-section" aria-labelledby="ready-term-list-title">
                <h2 id="ready-term-list-title">{sample.title}</h2>
                {sample.body && <Prose text={sample.body} />}
                {sample.items?.length ? <Points items={sample.items.map((item) => ({ title: item.title, text: item.body }))} /> : null}
              </section>
            ) : null}
            <Sections content={{ ...content, sections: rest }} />
            <section className="a-q-closing">
              <h2>Start with your term list</h2>
              <p>Everything on this page is free and stays on your device. Starting from prose notes or a text-based PDF instead? The <a href="/pdf-quiz-generator/">PDF quiz generator</a> covers that route, and the <a href="/fill-in-the-blank-quiz-generator/">Fill in the Blank Quiz Generator</a> turns the same notes into cloze sentences.</p>
              <a className="a-q-button a-q-button-primary" href="#quiz">Paste your list or try the sample</a>
            </section>
            {/* Visible last-updated marker, from this page's own
                content/vocabulary-quiz-generator.json `seo.dateModified`.
                Same <p><small><time> pattern as the pricing page's marker. */}
            {(() => {
              const dateModified = content.seo?.dateModified;
              if (typeof dateModified !== "string" || !dateModified) return null;
              const match = dateModified.match(/^(\d{4})-(\d{2})-(\d{2})/);
              const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
              return (
                <p className="a-q-updated">
                  <small>
                    Last updated{" "}
                    <time dateTime={match ? match[0] : dateModified}>
                      {match ? `${MONTHS[Number(match[2]) - 1]} ${Number(match[3])}, ${match[1]}` : dateModified}
                    </time>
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
