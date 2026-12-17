import { QuizTool, SampleLink } from "./QuizTool";
import { Sections, Prose, PageLinks } from "./ContentBlocks";
import { SiteHeader, SiteFooter, SkipLink } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import type { NativeRouteProps } from "./registry";

export default function HomePage({ route, content, config }: NativeRouteProps) {
  const strings = uiStringsFor();
  return (
    <>
      <SkipLink label="Skip to main content" />
      <SiteHeader config={config} route={route} />
      <main id="main">
        <section className="a-q-hero" aria-labelledby="page-title">
          <h1 id="page-title">{content.h1}</h1>
          <div className="a-q-tool-slot">
            <QuizTool strings={strings} />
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
              <figcaption>An example of what comes back: a cloze question with the excerpt it came from</figcaption>
              <div className="quiz-card">
                <p className="quiz-card-meta"><span>Question 1 · Cloze</span><span>1 of 8</span></p>
                <p>The mitochondrion is the <span className="blank">organelle</span> where most of the cell&apos;s ATP is produced.</p>
                <p className="quiz-source"><span className="quiz-source-label">From your notes</span><mark>“Mitochondria generate most of the cell&apos;s supply of ATP, used as chemical energy.”</mark></p>
              </div>
            </figure>
        </section>
        <div className="a-q-container">
          <PageLinks content={content} />
          <Sections content={content} pairs={["workflow", "offline-works", "for-teachers", "limitations"]} />
          <section className="a-q-closing">
            <h2>Make a quiz from your own notes</h2>
            <p>Paste a lesson or drop a file, and the first questions are on screen in seconds — nothing leaves your device.</p>
            <a className="a-q-button a-q-button-primary" href="#quiz">Add your notes and make the quiz</a>
          </section>
        </div>
      </main>
      <SiteFooter config={config} route={{ path: "/" }} />
    </>
  );
}
