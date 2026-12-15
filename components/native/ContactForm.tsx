"use client";
import { useState } from "react";

export function ContactForm() {
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setPending(true);
    setStatus("Sending…");
    try {
      const response = await fetch("/api/_site/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: String(data.get("name") ?? ""),
          email: String(data.get("email") ?? ""),
          message: String(data.get("message") ?? ""),
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (response.ok && body.stored) {
        setStatus(body.message || "Your message is stored. We reply to the email you gave.");
        form.reset();
      } else {
        setStatus(body.error === "invalid_email" ? "Please give a valid email address so we can reply."
          : body.error === "invalid_message" ? "Please write your message (at least 10 characters)."
          : body.error === "rate_limited" ? "You have sent several messages already — please try again a little later."
          : "Your message could not be stored just now. Please try again.");
      }
    } catch {
      setStatus("Your message could not be stored just now. Please try again.");
    } finally {
      setPending(false);
    }
  }
  return (
    <form className="a-q-contact-form" data-shipsite-contact onSubmit={onSubmit}>
      <label htmlFor="contact-name">Name (optional)</label>
      <input id="contact-name" name="name" type="text" autoComplete="name" />
      <label htmlFor="contact-email">Your email</label>
      <input id="contact-email" name="email" type="email" required autoComplete="email" />
      <label htmlFor="contact-message">Message</label>
      <textarea id="contact-message" name="message" required rows={6} />
      <button type="submit" className="a-q-button a-q-button-primary" disabled={pending} aria-busy={pending}>
        {pending ? "Sending…" : "Send message"}
      </button>
      <p data-shipsite-status role="status" aria-live="polite">{status}</p>
    </form>
  );
}
