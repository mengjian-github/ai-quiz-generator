import { Sections, SectionBody, Prose } from "./ContentBlocks";
import { SiteHeader, SiteFooter, SkipLink } from "@/components/site/SiteChrome";
import { ContactForm } from "./ContactForm";
import type { NativeRouteProps } from "./registry";

export default function ContactPage({ route, content, config }: NativeRouteProps) {
  return (
    <>
      <SkipLink label="Skip to main content" />
      <SiteHeader config={config} route={route} />
      <main id="main">
        <section className="a-q-hero a-q-narrow" aria-labelledby="page-title">
          <h1 id="page-title">{content.h1}</h1>
          <Prose text={content.heroText} />
        </section>
        <div className="a-q-container a-q-contact">
          <div className="a-q-contact-grid">
            <div className="a-q-contact-form-col">
              <h2>Write to us</h2>
              <ContactForm />
              <p>Or email <a href={`mailto:${config.contactEmail}`}>{config.contactEmail}</a>.</p>
            </div>
            <Sections content={{ ...content, sections: content.sections.slice(0, 1) }} />
          </div>
          <div className="a-q-contact-guide">
            {content.sections.slice(1).map(section => <SectionBody key={section.id} section={section} />)}
          <section className="a-q-closing">
            <h2>Try the tool first</h2>
            <p>Most questions about the quiz maker are answered by using it — it is free and runs on your device.</p>
            <a className="a-q-button a-q-button-primary" href="/">Open the quiz generator</a>
          </section>
          </div>
        </div>
      </main>
      <SiteFooter config={config} route={route} />
    </>
  );
}
