"use client";

import { track } from "@/lib/shipsite-events";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ToolFrame } from "@/components/Layout";
import { generateQuiz, isAnswerCorrect, type QuizQuestion } from "@/lib/quiz-engine";
import type { UiStrings } from "@/lib/ui-strings";

export const SAMPLE = `The planet Jupiter is the largest planet in our solar system. It is a gas giant with a diameter of about 139,820 kilometres. Jupiter's Great Red Spot is an enormous storm that has lasted for centuries. The planet has at least 95 recognised moons. Its four largest moons are called the Galilean moons because Galileo Galilei observed them in 1610. Europa has an icy surface and may hold a salty ocean underneath. Jupiter rotates faster than any other planet, completing one day in just under ten hours. Its strong magnetic field creates intense radiation belts around the planet.`;

/**
 * The tool's own output, computed from the same sample text the sample button loads,
 * shown next to the tool before any input so a visitor can verify what comes back.
 * It is a static preview: no customer action, no result state of its own.
 */
export function QuizExampleOutput({ strings, toolId = "quiz", sample = SAMPLE, cloze = false }: { strings: UiStrings; toolId?: string; sample?: string; cloze?: boolean }) {
  const t = strings.tool;
  const pool = generateQuiz(sample, 4).questions;
  const example = (cloze ? pool.find((q) => q.type === "cloze") : undefined) ?? pool[0];
  const [before, after] = example.prompt.split("_____");
  const first = sample.trim().split(/\n/)[0];
  const source = /[.!?]$/.test(first) ? first : `${first}.`;
  return (
    <figure className="a-q-example-figure quiz-example-output">
      <figcaption><strong>{t.sample}</strong> · {t.resultTitle}</figcaption>
      <div className="quiz-card">
        <p className="quiz-card-meta"><span>{example.type === "cloze" ? t.typeCloze : t.typeDefinition}</span></p>
        <p className="quiz-source"><mark>{source}</mark></p>
        <p className="quiz-question">{example.type === "cloze" ? <>{before}<strong aria-label={t.yourAnswer}>_____</strong>{after}</> : example.prompt}</p>
        <details className="quiz-hint">
          <summary>{t.answer}</summary>
          <p>{example.answer}</p>
        </details>
      </div>
      <p className="quiz-example-note">
        <a href={`#${toolId}-notes`}>{t.pasteNotes}</a> · <SampleLink label={t.sample} toolId={toolId} />
      </p>
    </figure>
  );
}

type Tab = "quiz" | "answers" | "cards";
type ToolStage = "idle" | "working" | "result" | "error";

function fileSize(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function extractPdf(file: File): Promise<string> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
  const document = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages: string[] = [];
  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const content = await page.getTextContent();
    pages.push(content.items.map((item) => ("str" in item ? item.str : "")).join(" "));
  }
  return pages.join("\n");
}

async function makePdf(questions: QuizQuestion[], title: string, answerHeading: string, fileName: string) {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const margin = 48;
  const width = 499;
  let y = 54;
  const space = (needed: number) => {
    if (y + needed > 790) { doc.addPage(); y = 54; }
  };
  const lines = (text: string, size = 11, gap = 17) => {
    doc.setFontSize(size);
    const wrapped = doc.splitTextToSize(text, width) as string[];
    wrapped.forEach((line) => { space(gap); doc.text(line, margin, y); y += gap; });
  };
  doc.setFont("helvetica", "bold");
  lines(title, 18, 25);
  doc.setFont("helvetica", "normal");
  y += 8;
  questions.forEach((question, index) => {
    lines(`${index + 1}. ${question.prompt}`, 11, 17);
    lines("________________________________________________________________", 10, 15);
    y += 8;
  });
  doc.addPage(); y = 54;
  doc.setFont("helvetica", "bold"); lines(answerHeading, 16, 23);
  doc.setFont("helvetica", "normal");
  questions.forEach((question, index) => {
    lines(`${index + 1}. ${question.answer}`, 11, 17);
    lines(`Source: ${question.source}`, 9, 14);
    y += 7;
  });
  doc.save(fileName);
}

export function SampleLink({ label, toolId }: { label: string; toolId?: string }) {
  const target = toolId ?? "quiz";
  const show = () => {
    // A link outside the editor can open an empty example, never overwrite a draft.
    const area = document.getElementById(target);
    area?.querySelector<HTMLButtonElement>("button[data-shipsite-example][data-empty-quiz]")?.click();
  };
  return <a href={`#${target}`} data-shipsite-sample="" className={toolId ? undefined : "a-q-cta-strong"} onClick={show}>{label}</a>;
}

export function QuizTool({ strings, toolId = "quiz", sample = SAMPLE, clozePreset = false }: { strings: UiStrings; toolId?: string; sample?: string; clozePreset?: boolean }) {
  const t = strings.tool;
  const e = strings.errors;
  const [notes, setNotes] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [count, setCount] = useState("8");
  const [shuffle, setShuffle] = useState(false);
  const [format, setFormat] = useState<"cloze" | "all">(clozePreset ? "cloze" : "all");
  const [stage, setStage] = useState<ToolStage>("idle");
  const [phase, setPhase] = useState("");
  const [error, setError] = useState("");
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [sourceWords, setSourceWords] = useState(0);
  const [tab, setTab] = useState<Tab>("quiz");
  const [current, setCurrent] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [graded, setGraded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [activeIds, setActiveIds] = useState<string[] | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const notesRef = useRef<HTMLTextAreaElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const ready = notes.trim().length > 0 || Boolean(file);

  const pause = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  const chooseFile = (chosen: File | null) => {
    if (!chosen || stage === "working") return;
    setError(""); setStage("idle");
    if (chosen.size > 10 * 1024 * 1024) { setError(e.fileTooLarge); setStage("error"); return; }
    if (!/\.(txt|md|markdown|pdf)$/i.test(chosen.name) && !["text/plain", "text/markdown", "application/pdf"].includes(chosen.type)) {
      setError(e.fileType); setStage("error"); return;
    }
    setFile(chosen); setNotes(""); setQuestions([]);
  };

  const run = async (sampleText?: string) => {
    if (stage === "working") return;
    if (!sampleText && !ready) {
      setError(e.missingInput); setStage("error"); notesRef.current?.focus(); return;
    }
    setStage("working"); setQuestions([]); setEditing(false); setRevealed(false); setError(""); setGraded(false); setAnswers({}); setActiveIds(null); setCurrent(0); setTab("quiz");
    try {
      let text = sampleText ?? notes;
      if (!sampleText && file) {
        setPhase(t.readingFile); await pause();
        text = file.name.toLowerCase().endsWith(".pdf") || file.type === "application/pdf" ? await extractPdf(file) : await file.text();
      }
      setPhase(t.findingPassages); await pause();
      await new Promise<void>((resolve) => setTimeout(resolve, 30));
      setPhase(t.writingQuestions); await pause();
      const generated = generateQuiz(text, Number(count), shuffle, t.pdfTitle);
      const clozeOnly = format === "cloze" ? generated.questions.filter((q) => q.type === "cloze") : [];
      setQuestions(clozeOnly.length > 0 ? clozeOnly : generated.questions); setSourceWords(text.trim().split(/\s+/).filter(Boolean).length); setStage("result");
      setTimeout(() => resultRef.current?.scrollIntoView({ behavior: "auto", block: "start" }), 60);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "";
      setError(message === "source_too_short" ? e.sourceTooShort : message === "no_sentences" ? e.noSentences : message === "no_keywords" ? e.noKeywords : file?.name.toLowerCase().endsWith(".pdf") ? e.pdfRead : e.generic);
      setStage("error");
    }
  };

  const activeQuestions = activeIds ? activeIds.map((id) => questions.find((q) => q.id === id)).filter((q): q is QuizQuestion => Boolean(q)) : questions;
  const question = activeQuestions[Math.min(current, Math.max(0, activeQuestions.length - 1))];
  const correctCount = questions.filter((q) => isAnswerCorrect(q, answers[q.id] ?? "")).length;
  const unanswered = questions.filter((q) => !(answers[q.id] ?? "").trim()).length;

  const lastQuestion = current === activeQuestions.length - 1;
  function showQuestion(index: number) {
    setCurrent(index);
    setEditing(false);
    setRevealed(false);
    requestAnimationFrame(() => {
      const card = resultRef.current?.querySelector<HTMLElement>(".quiz-card");
      if (card && card.getBoundingClientRect().top < 74) card.scrollIntoView({ block: "start" });
    });
  }

  const download = async () => {
    setPdfBusy(true); setError("");
    try { await makePdf(questions, t.pdfTitle, t.pdfAnswerKey, t.pdfName); track("export", { format: "pdf" }); }
    catch { setError(e.pdfMake); setStage("error"); }
    finally { setPdfBusy(false); }
  };
  const retryMistakes = () => {
    const wrong = questions.filter((q) => !isAnswerCorrect(q, answers[q.id] ?? "")).map((q) => q.id);
    const ids = wrong.length ? wrong : questions.map((q) => q.id);
    const remaining = { ...answers };
    ids.forEach((id) => { remaining[id] = ""; });
    setEditing(false);
    setAnswers(remaining); setActiveIds(ids); setCurrent(0); setGraded(false); setTab("quiz");
  };

  const toolState: "idle" | "working" | "success" | "error" = stage === "result" ? "success" : stage;
  const errorCode = (message: string): string => {
    if (message === e.fileTooLarge) return "too_large";
    if (message === e.fileType) return "unsupported_format";
    if (message === e.sourceTooShort) return "source_too_short";
    if (message === e.noSentences) return "no_sentences";
    if (message === e.noKeywords) return "no_keywords";
    if (message === e.pdfRead) return "pdf_read";
    if (message === e.pdfMake) return "pdf_make";
    if (message === e.missingInput) return "missing_input";
    return "generic";
  };
  return (
    <ToolFrame id={toolId} label={strings.tool.resultTitle} state={toolState} error={stage === "error" && error ? errorCode(error) : undefined}>
      <div data-capability="make-quiz" data-operation="make-quiz">
      <div className={questions.length > 0 && stage !== "working" ? "quiz-input-step-complete" : "quiz-input-step"}>
      <div className="quiz-input-grid" inert={stage === "working"}>
        <div className="quiz-notes-field">
          <div className="ss-repel">
            <label htmlFor={`${toolId}-notes`}>{t.pasteNotes}</label>
            <div className="quiz-field-under"><span id={`${toolId}-notes-hint`}>{t.pasteHint}</span><button className={!ready && stage !== "working" ? "primary-button" : "quiet-action"} type="button" data-shipsite-example data-empty-quiz={!notes && !file && stage === "idle" && !questions.length ? "" : undefined} data-shipsite-example-credit="Original sample text © AI Quiz Generator" onClick={() => { setNotes(sample); setQuestions([]); setFile(null); setError(""); setStage("idle"); void run(sample); }}>{t.sample}</button></div>
          </div>
          <textarea id={`${toolId}-notes`} ref={notesRef} data-tool-input="notes" value={notes} onChange={(event) => { setNotes(event.target.value); setFile(null); setQuestions([]); setError(""); setStage("idle"); }} placeholder="Paste your notes here…" rows={6} aria-describedby={`${toolId}-notes-hint`} />
        </div>
        <div className={`quiz-file-field${file ? " is-ready" : ""}${dragging ? " is-dragging" : ""}`} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); chooseFile(event.dataTransfer.files[0] ?? null); }}>
          <label className={`secondary-button quiz-file-button${file ? " is-quiet" : ""}`}>
            <input ref={fileRef} className="quiz-file-input" data-tool-input="source-file" type="file" accept=".txt,.md,.markdown,.pdf,text/plain,text/markdown,application/pdf" onChange={(event) => { chooseFile(event.target.files?.[0] ?? null); event.target.value = ""; }} />
            <svg aria-hidden="true" viewBox="0 0 24 24" width="25" height="25"><path d="M12 16V4m0 0L7 9m5-5 5 5M5 14v5h14v-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            <span>{file ? t.replaceFile : t.chooseFile}</span>
          </label>
          <span className="quiz-file-meta">{file ? t.fileReady.replace("{name}", file.name).replace("{size}", fileSize(file.size)) : t.fileHint}</span>
        </div>
      </div>
      <details className="quiz-options" inert={stage === "working"}>
        <summary>{t.moreOptions}</summary>
        <div className="quiz-options-row">
          <label htmlFor={`${toolId}-count`}>{t.questionCount}<select id={`${toolId}-count`} data-tool-input="question-count" value={count} onChange={(event) => setCount(event.target.value)}>{["4", "6", "8", "10", "12", "16", "20"].map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
          <span>{t.questionCountHint}</span>
          {clozePreset && <label htmlFor={`${toolId}-format`}>Question type<select id={`${toolId}-format`} value={format} onChange={(event) => setFormat(event.target.value as "cloze" | "all")}><option value="cloze">{t.typeCloze}</option><option value="all">{t.typeDefinition} + {t.typeCloze}</option></select></label>}
          <label className="quiz-check"><input type="checkbox" checked={shuffle} onChange={(event) => setShuffle(event.target.checked)} />{t.shuffle}</label>
        </div>
      </details>
      <div className="quiz-run-row">
        <button type="button" className={`${ready ? "primary-button" : "secondary-button"} quiz-primary`} data-action="generate" data-jtbd-action="make" aria-disabled={!ready || stage === "working"} aria-busy={stage === "working"} onClick={() => void run()}>{stage === "working" ? t.making : ready ? t.makeQuiz : t.addInput}</button>
        <span className="quiz-privacy"><svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17"><path d="M7 10V7a5 5 0 0 1 10 0v3M5 10h14v10H5z" fill="none" stroke="currentColor" strokeWidth="1.7" /></svg>{t.localOnly}</span>
      </div>
      </div>
      {error && <p className="quiz-error" role="alert" data-error={error}>{error}</p>}
      {stage === "working" && <div className="quiz-working" role="status"><span>{phase}</span><div className="quiz-progress" role="progressbar" aria-label={t.progress} aria-valuemin={0} aria-valuemax={100} aria-valuenow={phase === t.readingFile ? 30 : phase === t.findingPassages ? 60 : 85}><span style={{ width: phase === t.readingFile ? "30%" : phase === t.findingPassages ? "60%" : "85%" }} /></div></div>}

      {questions.length > 0 && stage !== "working" && <div className="quiz-result" data-tool-output data-output={`${questions.length}-questions`} ref={resultRef}>
        <div className="quiz-result-heading"><div><span className="quiz-result-kicker">{t.questionsReady.replace("{count}", String(questions.length))}</span><h3>{t.resultTitle}</h3></div><span>{t.sourceWords.replace("{count}", sourceWords.toLocaleString())}</span></div>
        <div className="quiz-result-actions" role="group" aria-label={t.resultTitle}>
          <div className="quiz-tabs">{(["quiz", "answers", "cards"] as Tab[]).map((value) => <button key={value} type="button" data-tab={value} aria-current={tab === value ? "true" : undefined} onClick={() => { setTab(value); setEditing(false); setRevealed(false); }}>{value === "quiz" ? t.quizTab : value === "answers" ? t.answersTab : t.cardsTab}</button>)}</div>
          <button className="secondary-button" type="button" data-shipsite-export="pdf" disabled={pdfBusy} aria-busy={pdfBusy} onClick={download}>{pdfBusy ? t.preparingPdf : t.downloadPdf}</button>
        </div>

        {question && <div className="quiz-card" hidden={tab !== "quiz"}>
          <div className="quiz-card-meta"><span>{t.questionOf.replace("{current}", String(current + 1)).replace("{total}", String(activeQuestions.length))}</span><span>{question.type === "cloze" ? t.typeCloze : t.typeDefinition}</span></div>
          {editing ? <div className="quiz-edit-fields"><label>{t.editPrompt}<textarea value={question.prompt} rows={3} onChange={(event) => setQuestions(questions.map((q) => q.id === question.id ? { ...q, prompt: event.target.value } : q))} /></label><label>{t.editAnswer}<input value={question.answer} onChange={(event) => setQuestions(questions.map((q) => q.id === question.id ? { ...q, answer: event.target.value, acceptedAnswers: [event.target.value] } : q))} /></label></div> : <p className="quiz-question" aria-live="polite">{question.prompt}</p>}
          <label className="quiz-answer-label">{t.yourAnswer}<input data-answer={question.id} value={answers[question.id] ?? ""} onChange={(event) => setAnswers({ ...answers, [question.id]: event.target.value })} placeholder={t.answerPlaceholder} autoComplete="off" /></label>
          {graded && <p className={`quiz-answer-state ${isAnswerCorrect(question, answers[question.id] ?? "") ? "is-correct" : "is-wrong"}`}>{!(answers[question.id] ?? "").trim() ? t.incomplete : isAnswerCorrect(question, answers[question.id] ?? "") ? t.correct : t.incorrect}</p>}
          <details key={question.id} className="quiz-hint" open={graded}>
            <summary>{graded ? t.source : "Hint: see the source passage"}</summary>
            <p className="quiz-source"><mark>{question.source}</mark></p>
          </details>
          <div className="quiz-card-footer">
            <button type="button" className="quiet-action" onClick={() => setEditing(!editing)}>{editing ? t.saveEdit : t.edit}</button>
            <div>
              <button type="button" className="icon-button" aria-label={t.previous} disabled={current === 0} onClick={() => showQuestion(current - 1)}>←</button>
              {!lastQuestion && <button type="button" className="primary-button quiz-next" aria-label={t.next} onClick={() => showQuestion(current + 1)}>{t.next}<span aria-hidden="true">→</span></button>}
              {lastQuestion && !graded && <button type="button" className="primary-button quiz-next" data-action="grade" onClick={() => setGraded(true)}>{t.checkAnswers}</button>}
            </div>
          </div>
        </div>}

        {<ol className="answer-key" hidden={tab !== "answers"}>{questions.map((q, index) => <li key={q.id}><div><strong>{q.prompt}</strong><p>{t.answer}: <b>{q.answer}</b></p><details><summary>{t.source}</summary><p>{q.source}</p></details></div><span aria-hidden="true">{index + 1}</span></li>)}</ol>}
        {<div className="flashcard-wrap" hidden={tab !== "cards"}><button type="button" className={`flashcard${revealed ? " is-revealed" : ""}`} onClick={() => setRevealed(!revealed)}><span>{t.questionOf.replace("{current}", String(current + 1)).replace("{total}", String(activeQuestions.length))}</span><strong>{revealed ? question.answer : question.prompt}</strong>{!revealed && <small>{t.flashcardFront}</small>}<u>{revealed ? t.hideAnswer : t.reveal}</u></button><div className="flashcard-nav"><button type="button" className="icon-button" aria-label={t.previous} disabled={current === 0} onClick={() => { setCurrent(Math.max(0, current - 1)); setRevealed(false); }}>←</button><button type="button" className="icon-button" aria-label={t.next} disabled={current >= activeQuestions.length - 1} onClick={() => { setCurrent(Math.min(activeQuestions.length - 1, current + 1)); setRevealed(false); }}>→</button></div></div>}
        {tab === "quiz" && <div className="quiz-grade-row"><div>{!lastQuestion && !graded && <button type="button" className="quiet-action" data-action="grade" onClick={() => setGraded(true)}>{t.checkAnswers}</button>}{graded && <button type="button" className="quiet-action" onClick={retryMistakes}>{correctCount === questions.length ? t.retryAll : t.retryMistakes}</button>}</div>{graded && <p role="status"><strong>{t.checkedScore.replace("{correct}", String(correctCount)).replace("{total}", String(questions.length))}</strong>{unanswered > 0 && <span> {t.unanswered.replace("{count}", String(unanswered))}</span>}</p>}</div>}
        <details className="quiz-more"><summary>{t.resultOptions}</summary><div className="quiz-more-row"><button type="button" className="quiet-action" onClick={() => window.print()}>{t.print}</button><button type="button" className="quiet-action" onClick={() => { setQuestions([]); setNotes(""); setFile(null); setAnswers({}); setGraded(false); setStage("idle"); setError(""); notesRef.current?.focus(); }}>{t.startOver}</button></div></details>
      </div>}
      {questions.length > 0 && stage !== "working" && createPortal(<article className="quiz-print">
        <h2>{t.pdfTitle}</h2>
        <ol>{questions.map(q => <li key={q.id}><div>{q.prompt}</div><div className="quiz-print-line" /></li>)}</ol>
        <section>
          <h2>{t.pdfAnswerKey}</h2>
          <ol>{questions.map(q => <li key={q.id}><strong>{q.answer}</strong><p>{t.source} · {q.source}</p></li>)}</ol>
        </section>
      </article>, document.body)}
        </div>
    </ToolFrame>
  );
}
