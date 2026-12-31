"use client";

import { track } from "@/lib/shipsite-events";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ToolFrame } from "@/components/Layout";
import { generateTrueFalse, sourceIsInNotes, TrueFalseError, type TrueFalseItem } from "@/lib/true-false-engine";
import { SAMPLE } from "@/lib/quiz-sample";
import type { UiStrings } from "@/lib/ui-strings";
import { extractPdf } from "./QuizTool";

type ToolStage = "idle" | "working" | "result" | "error";

/** The page's own words for the true or false tool. */
const L = {
  notes: "Your notes",
  notesHint: "Paste a lesson, article or study notes. Nothing is uploaded.",
  chooseFile: "Choose file",
  replaceFile: "Choose a different file",
  fileHint: "TXT, Markdown or text-based PDF, up to 10 MB.",
  fileReady: "{name} · {size}",
  sample: "Try a sample",
  moreOptions: "More options",
  count: "Number of statements",
  countHint: "One statement for each sentence the tool can use, up to this number.",
  addInput: "Add notes or choose a file",
  make: "Make the true or false quiz",
  making: "Making your statements…",
  readingFile: "Reading your file…",
  finding: "Finding sentences that state a fact…",
  writing: "Writing statements and the answer key…",
  progress: "Quiz generation progress",
  localOnly: "Private by design: generation happens in this browser.",
  sourceWords: "{count} source words",
  ready: "{count} statements ready",
  resultTitle: "Your true or false quiz",
  statementOf: "Statement {current} of {total}",
  true: "True",
  false: "False",
  answer: "Answer",
  check: "Check answers",
  checkedScore: "You answered {correct} of {total} correctly.",
  unanswered: "{count} still unanswered",
  correct: "Correct",
  incorrect: "Not quite",
  incomplete: "Not answered yet",
  source: "Source sentence",
  sourceHint: "Show the sentence from your notes",
  edit: "Edit statement",
  saveEdit: "Save statement",
  editStatement: "Statement",
  editAnswer: "Answer",
  editSource: "Source sentence",
  remove: "Delete statement",
  answerKey: "Answer key",
  answerKeyNote: "Each answer with the sentence from your notes that proves it.",
  print: "Print quiz and answer key",
  startOver: "Start over",
  printTitle: "True or false quiz",
  notInNotes: "This sentence is no longer in your notes. Read it once more before printing.",
  changed: "One fact changed: “{from}” in the source sentence became “{to}” in the statement.",
  loadExample: "Load this example into the quiz",
  tooShort: "Your text is too short. Add at least a dozen words in complete sentences.",
  noSentences: "No complete sentences were found. End each statement with a full stop.",
  noStatements: "No sentence is long enough to make a fair statement. Use sentences of six to forty-five words that end with a full stop.",
};

function fileSize(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");

/** A link outside the tool that opens the example in the tool's own empty quiz. */
export function TrueFalseSampleLink({ label, toolId = "true-false-quiz" }: { label: string; toolId?: string }) {
  const show = () => {
    // A link outside the editor can open an empty example, never overwrite a draft.
    document.getElementById(toolId)?.querySelector<HTMLButtonElement>("button[data-shipsite-example][data-empty-quiz]")?.click();
  };
  return <a href={`#${toolId}`} data-shipsite-sample="" onClick={show}>{label}</a>;
}

/**
 * The tool's own output for the sample text, computed with the same engine the tool runs:
 * one statement, its answer, and the sentence of the sample that proves it.
 */
export function TrueFalseWorkedExample({ toolId = "true-false-quiz", sample = SAMPLE }: { toolId?: string; sample?: string }) {
  const result = generateTrueFalse(sample, 8);
  const item = result.items.find((entry) => entry.change) ?? result.items[0];
  const position = result.items.indexOf(item) + 1;
  return (
    <figure className="a-q-example-figure" data-product-demo="public-sample">
      <figcaption>{`Actual output from “Try a sample” · Statement ${position} of ${result.items.length}`}</figcaption>
      <div className="quiz-card" data-demo-result>
        <p className="quiz-card-meta"><span>Statement</span><span>{L.answer}: {item.answer ? L.true : L.false}</span></p>
        <p className="quiz-question">{item.statement}</p>
        <p className="quiz-source"><span className="quiz-source-label">{L.source}</span><mark>{item.source}</mark></p>
        {item.change ? <p className="tf-change">{fill(L.changed, { from: item.change.from, to: item.change.to })}</p> : null}
      </div>
      <p className="quiz-example-note"><TrueFalseSampleLink label={L.loadExample} toolId={toolId} /></p>
    </figure>
  );
}

export function TrueFalseTool({ strings, toolId = "true-false-quiz", sample = SAMPLE }: { strings: UiStrings; toolId?: string; sample?: string }) {
  const e = strings.errors;
  const [notes, setNotes] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [count, setCount] = useState("8");
  const [stage, setStage] = useState<ToolStage>("idle");
  const [phase, setPhase] = useState("");
  const [error, setError] = useState("");
  const [items, setItems] = useState<TrueFalseItem[]>([]);
  const [sourceText, setSourceText] = useState("");
  const [sourceWords, setSourceWords] = useState(0);
  const [answers, setAnswers] = useState<Record<string, boolean>>({});
  const [graded, setGraded] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const notesRef = useRef<HTMLTextAreaElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const ready = notes.trim().length > 0 || Boolean(file);
  const empty = !notes && !file && stage === "idle" && items.length === 0;

  const pause = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  const chooseFile = (chosen: File | null) => {
    if (!chosen || stage === "working") return;
    setError(""); setStage("idle");
    if (chosen.size > 10 * 1024 * 1024) { setError(e.fileTooLarge); setStage("error"); return; }
    if (!/\.(txt|md|markdown|pdf)$/i.test(chosen.name) && !["text/plain", "text/markdown", "application/pdf"].includes(chosen.type)) {
      setError(e.fileType); setStage("error"); return;
    }
    setFile(chosen); setNotes(""); setItems([]);
  };

  const run = async (sampleText?: string) => {
    if (stage === "working") return;
    if (!sampleText && !ready) {
      setError(e.missingInput); setStage("error"); notesRef.current?.focus(); return;
    }
    setStage("working"); setItems([]); setEditingId(null); setError(""); setGraded(false); setAnswers({});
    try {
      let text = sampleText ?? notes;
      if (!sampleText && file) {
        setPhase(L.readingFile); await pause();
        text = file.name.toLowerCase().endsWith(".pdf") || file.type === "application/pdf" ? await extractPdf(file) : await file.text();
      }
      setPhase(L.finding); await pause();
      await new Promise<void>((resolve) => setTimeout(resolve, 30));
      setPhase(L.writing); await pause();
      const generated = generateTrueFalse(text, Number(count));
      setItems(generated.items); setSourceText(text); setSourceWords(generated.words); setStage("result");
      setTimeout(() => resultRef.current?.scrollIntoView({ behavior: "auto", block: "start" }), 60);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "";
      setError(cause instanceof TrueFalseError
        ? message === "source_too_short" ? L.tooShort : message === "no_sentences" ? L.noSentences : L.noStatements
        : file?.name.toLowerCase().endsWith(".pdf") ? e.pdfRead : e.generic);
      setStage("error");
    }
  };

  const update = (id: string, patch: Partial<TrueFalseItem>) => {
    setItems(items.map((item) => item.id === id ? { ...item, ...patch } : item));
    setGraded(false);
  };
  const remove = (id: string) => {
    const remaining = items.filter((item) => item.id !== id);
    setItems(remaining); setGraded(false); setEditingId(null);
    const next = { ...answers };
    delete next[id];
    setAnswers(next);
  };
  const startOver = () => {
    setItems([]); setNotes(""); setFile(null); setAnswers({}); setGraded(false); setEditingId(null); setStage("idle"); setError(""); notesRef.current?.focus();
  };

  const correctCount = items.filter((item) => answers[item.id] === item.answer).length;
  const unanswered = items.filter((item) => answers[item.id] === undefined).length;
  const toolState: "idle" | "working" | "success" | "error" = stage === "result" ? "success" : stage;
  const errorCode = (message: string): string => {
    if (message === e.fileTooLarge) return "too_large";
    if (message === e.fileType) return "unsupported_format";
    if (message === e.missingInput) return "missing_input";
    if (message === L.tooShort) return "source_too_short";
    if (message === L.noSentences) return "no_sentences";
    if (message === L.noStatements) return "no_statements";
    if (message === e.pdfRead) return "pdf_read";
    return "generic";
  };
  const print = () => { track("export", { format: "print" }); window.print(); };

  return (
    <ToolFrame id={toolId} label={L.resultTitle} state={toolState} error={stage === "error" && error ? errorCode(error) : undefined}>
      <div data-capability="make-true-false-quiz" data-operation="make-true-false-quiz">
        <div className={items.length > 0 && stage !== "working" ? "quiz-input-step-complete" : "quiz-input-step"}>
          <div className="quiz-input-grid" inert={stage === "working"}>
            <div className="quiz-notes-field">
              <div className="ss-repel">
                <label htmlFor={`${toolId}-notes`}>{L.notes}</label>
                <div className="quiz-field-under"><span id={`${toolId}-notes-hint`}>{L.notesHint}</span><button className={!ready && stage !== "working" ? "secondary-button" : "quiet-action"} type="button" data-shipsite-example data-empty-quiz={empty ? "" : undefined} data-shipsite-example-credit="Original sample text © AI Quiz Generator" onClick={() => { setNotes(sample); setItems([]); setFile(null); setError(""); setStage("idle"); void run(sample); }}>{L.sample}</button></div>
              </div>
              <textarea id={`${toolId}-notes`} ref={notesRef} data-tool-input="notes" value={notes} onChange={(event) => { setNotes(event.target.value); setFile(null); setItems([]); setError(""); setStage("idle"); }} placeholder="Paste your notes here…" rows={6} aria-describedby={`${toolId}-notes-hint`} />
            </div>
            <div className={`quiz-file-field${file ? " is-ready" : ""}${dragging ? " is-dragging" : ""}`} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); chooseFile(event.dataTransfer.files[0] ?? null); }}>
              <label className={`secondary-button quiz-file-button${file ? " is-quiet" : ""}`}>
                <input ref={fileRef} className="quiz-file-input" data-tool-input="source-file" type="file" accept=".txt,.md,.markdown,.pdf,text/plain,text/markdown,application/pdf" onChange={(event) => { chooseFile(event.target.files?.[0] ?? null); event.target.value = ""; }} />
                <svg aria-hidden="true" viewBox="0 0 24 24" width="25" height="25"><path d="M12 16V4m0 0L7 9m5-5 5 5M5 14v5h14v-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                <span>{file ? L.replaceFile : L.chooseFile}</span>
              </label>
              <span className="quiz-file-meta">{file ? fill(L.fileReady, { name: file.name, size: fileSize(file.size) }) : L.fileHint}</span>
            </div>
          </div>
          <details className="quiz-options" inert={stage === "working"}>
            <summary>{L.moreOptions}</summary>
            <div className="quiz-options-row">
              <label htmlFor={`${toolId}-count`}>{L.count}<select id={`${toolId}-count`} data-tool-input="question-count" value={count} onChange={(event) => setCount(event.target.value)}>{["4", "6", "8", "10", "12", "16", "20"].map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
              <span>{L.countHint}</span>
            </div>
          </details>
          <div className="quiz-run-row">
            <button type="button" className="primary-button quiz-primary" data-action="generate" data-jtbd-action="make" aria-busy={stage === "working"} onClick={() => void run()}>{stage === "working" ? L.making : ready ? L.make : L.addInput}</button>
            <span className="quiz-privacy"><svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17"><path d="M7 10V7a5 5 0 0 1 10 0v3M5 10h14v10H5z" fill="none" stroke="currentColor" strokeWidth="1.7" /></svg>{L.localOnly}</span>
          </div>
        </div>
        {error && <p className="quiz-error" role="alert" data-error={error}>{error}</p>}
        {stage === "working" && <div className="quiz-working" role="status"><span>{phase}</span><div className="quiz-progress" role="progressbar" aria-label={L.progress} aria-valuemin={0} aria-valuemax={100} aria-valuenow={phase === L.readingFile ? 30 : phase === L.finding ? 60 : 85}><span style={{ width: phase === L.readingFile ? "30%" : phase === L.finding ? "60%" : "85%" }} /></div></div>}

        {items.length > 0 && stage !== "working" && <div className="quiz-result" data-tool-output data-output={`${items.length}-statements`} ref={resultRef}>
          <div className="quiz-result-heading"><div><span className="quiz-result-kicker">{fill(L.ready, { count: String(items.length) })}</span><h3>{L.resultTitle}</h3></div><span>{fill(L.sourceWords, { count: sourceWords.toLocaleString() })}</span></div>
          <div className="quiz-result-actions" role="group" aria-label={L.resultTitle}>
            <button className="secondary-button" type="button" data-shipsite-export="print" onClick={print}>{L.print}</button>
          </div>
          <ol className="tf-list">
            {items.map((item, index) => {
              const editing = editingId === item.id;
              const chosen = answers[item.id];
              const state = chosen === undefined ? "incomplete" : chosen === item.answer ? "correct" : "wrong";
              return (
                <li key={item.id} className="quiz-card tf-item">
                  <div className="quiz-card-meta"><span>{fill(L.statementOf, { current: String(index + 1), total: String(items.length) })}</span></div>
                  {editing ? (
                    <div className="quiz-edit-fields">
                      <label>{L.editStatement}<textarea value={item.statement} rows={3} onChange={(event) => update(item.id, { statement: event.target.value })} /></label>
                      <label>{L.editAnswer}<select value={item.answer ? "true" : "false"} onChange={(event) => update(item.id, { answer: event.target.value === "true" })}><option value="true">{L.true}</option><option value="false">{L.false}</option></select></label>
                      <label>{L.editSource}<textarea value={item.source} rows={3} onChange={(event) => update(item.id, { source: event.target.value })} /></label>
                    </div>
                  ) : <p className="quiz-question">{item.statement}</p>}
                  <div className="tf-choices" role="group" aria-label={fill(L.statementOf, { current: String(index + 1), total: String(items.length) })}>
                    <button type="button" className="tf-choice" aria-pressed={chosen === true} onClick={() => { setAnswers({ ...answers, [item.id]: true }); setGraded(false); }}>{L.true}</button>
                    <button type="button" className="tf-choice" aria-pressed={chosen === false} onClick={() => { setAnswers({ ...answers, [item.id]: false }); setGraded(false); }}>{L.false}</button>
                  </div>
                  {graded && <p className={`quiz-answer-state ${state === "correct" ? "is-correct" : "is-wrong"}`}>{state === "incomplete" ? L.incomplete : state === "correct" ? L.correct : L.incorrect}</p>}
                  <details className="quiz-hint" open={graded}>
                    <summary>{graded ? L.source : L.sourceHint}</summary>
                    <p className="quiz-source"><mark>{item.source}</mark></p>
                    {!sourceIsInNotes(item.source, sourceText) && <p className="tf-note">{L.notInNotes}</p>}
                  </details>
                  <div className="quiz-card-footer">
                    <button type="button" className="quiet-action" onClick={() => setEditingId(editing ? null : item.id)}>{editing ? L.saveEdit : L.edit}</button>
                    <button type="button" className="quiet-action" onClick={() => remove(item.id)}>{L.remove}</button>
                  </div>
                </li>
              );
            })}
          </ol>
          <div className="quiz-grade-row">
            <button type="button" className="primary-button" data-action="grade" onClick={() => setGraded(true)}>{L.check}</button>
            {graded && <p role="status"><strong>{fill(L.checkedScore, { correct: String(correctCount), total: String(items.length) })}</strong>{unanswered > 0 && <span> {fill(L.unanswered, { count: String(unanswered) })}</span>}</p>}
          </div>
          <section className="tf-key" aria-labelledby={`${toolId}-key-title`}>
            <h3 id={`${toolId}-key-title`}>{L.answerKey}</h3>
            <p>{L.answerKeyNote}</p>
            <ol className="answer-key">{items.map((item, index) => <li key={item.id}><div><strong>{item.statement}</strong><p>{L.answer}: <b>{item.answer ? L.true : L.false}</b></p><p>{L.source}: {item.source}</p></div><span aria-hidden="true">{index + 1}</span></li>)}</ol>
          </section>
          <details className="quiz-more"><summary>Quiz actions</summary><div className="quiz-more-row"><button type="button" className="quiet-action" onClick={print}>{L.print}</button><button type="button" className="quiet-action" onClick={startOver}>{L.startOver}</button></div></details>
        </div>}
        {items.length > 0 && stage !== "working" && createPortal(<article className="quiz-print">
          <h2>{L.printTitle}</h2>
          <ol>{items.map((item) => <li key={item.id}><div>{item.statement}</div><div className="tf-print-choices">☐ {L.true} &nbsp;&nbsp; ☐ {L.false}</div></li>)}</ol>
          <section>
            <h2>{L.answerKey}</h2>
            <ol>{items.map((item) => <li key={item.id}><strong>{item.answer ? L.true : L.false}</strong><p>{L.source}: {item.source}</p></li>)}</ol>
          </section>
        </article>, document.body)}
      </div>
    </ToolFrame>
  );
}
