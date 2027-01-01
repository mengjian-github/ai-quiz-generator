"use client";

import { track } from "@/lib/shipsite-events";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ToolFrame } from "@/components/Layout";
import {
  answerMatches,
  generateMatching,
  MatchingError,
  sourceIsInNotes,
  type MatchItem,
} from "@/lib/matching-engine";
import { MATCHING_SAMPLE } from "@/lib/quiz-sample";
import type { UiStrings } from "@/lib/ui-strings";

type ToolStage = "idle" | "working" | "result" | "error";

const L = {
  notes: "Your notes",
  notesHint: "Paste classroom notes with one term and its definition per line, such as “Osmosis: movement of water across a semi-permeable membrane.” Nothing is uploaded.",
  sample: "Try a sample",
  moreOptions: "More options",
  count: "Number of questions",
  countHint: "One question for each term-definition pair the tool finds, up to this number.",
  addInput: "Add notes",
  make: "Make the matching quiz",
  making: "Making your matching questions…",
  parsing: "Finding term-definition pairs…",
  writing: "Writing prompts and the answer key…",
  progress: "Matching quiz progress",
  localOnly: "Private by design: matching questions are built in this browser.",
  sourceWords: "{count} source words",
  ready: "{count} pairs ready",
  resultTitle: "Your matching quiz",
  questionOf: "Question {current} of {total}",
  prompt: "Write the term that matches this definition",
  yourAnswer: "Your answer",
  check: "Check answers",
  checkedScore: "You answered {correct} of {total} correctly.",
  unanswered: "{count} still unanswered",
  correct: "Correct",
  incorrect: "Not quite",
  incomplete: "Not answered yet",
  answer: "Term",
  source: "Source sentence",
  sourceHint: "Show the sentence from your notes",
  edit: "Edit pair",
  saveEdit: "Save pair",
  editTerm: "Term",
  editDefinition: "Definition (the prompt learners see)",
  editSource: "Source sentence",
  remove: "Delete question",
  answerKey: "Answer key",
  answerKeyNote: "Each term with its definition and the sentence from your notes that proves it.",
  print: "Print quiz and answer key",
  startOver: "Start over",
  printTitle: "Matching quiz",
  printTag: "Write the term next to each definition.",
  notInNotes: "This sentence is no longer in your notes. Read it once more before printing.",
  flagTermInDefinition: "The definition contains the term itself, so it gives the answer away. Reword the definition or delete the question.",
  flagTermInOther: "Another definition also mentions this term. Check that the clue points to only one answer.",
  flagDuplicate: "Another question uses the same definition. Reword one definition or delete the extra question.",
  loadExample: "Load this example into the quiz",
  tooShort: "Your text is too short. Add at least a dozen words in note lines.",
  noPairs: "No term-definition pairs were found. Write each pair on one line as “Term: definition” with a colon or dash between them.",
  tooFew: "At least three term-definition pairs are needed for a fair matching question.",
  generic: "The notes could not be read. Check that each line contains a term, a colon and a definition.",
};

const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");

/** A link outside the tool that loads the sample into an empty quiz without overwriting a draft. */
export function MatchingSampleLink({ label, toolId = "matching-quiz" }: { label: string; toolId?: string }) {
  const show = () => {
    document.getElementById(toolId)?.querySelector<HTMLButtonElement>("button[data-shipsite-example][data-empty-quiz]")?.click();
  };
  return <a href={`#${toolId}`} data-shipsite-sample="" onClick={show}>{label}</a>;
}

/** The tool's own output for the sample text, computed with the same engine the tool runs. */
export function MatchingWorkedExample({ toolId = "matching-quiz", sample = MATCHING_SAMPLE }: { toolId?: string; sample?: string }) {
  const result = generateMatching(sample, 20);
  const item = result.items[0];
  return (
    <figure className="a-q-example-figure" data-product-demo="public-sample">
      <figcaption>{`Actual output from “Try a sample” · Question 1 of ${result.items.length}`}</figcaption>
      <div className="quiz-card" data-demo-result>
        <p className="quiz-card-meta"><span>Definition</span><span>{L.answer}: {item.term}</span></p>
        <p className="quiz-question">{item.definition}</p>
        <p className="quiz-source"><span className="quiz-source-label">{L.source}</span><mark>{item.source}</mark></p>
      </div>
      <p className="quiz-example-note"><MatchingSampleLink label={L.loadExample} toolId={toolId} /></p>
    </figure>
  );
}

export function MatchingQuizTool({ strings, toolId = "matching-quiz", sample = MATCHING_SAMPLE }: { strings: UiStrings; toolId?: string; sample?: string }) {
  const e = strings.errors;
  const [notes, setNotes] = useState("");
  const [count, setCount] = useState("20");
  const [stage, setStage] = useState<ToolStage>("idle");
  const [phase, setPhase] = useState("");
  const [error, setError] = useState("");
  const [items, setItems] = useState<MatchItem[]>([]);
  const [sourceText, setSourceText] = useState("");
  const [sourceWords, setSourceWords] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [graded, setGraded] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const notesRef = useRef<HTMLTextAreaElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const ready = notes.trim().length > 0;
  const empty = !notes && stage === "idle" && items.length === 0;

  const pause = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

  const run = async (sampleText?: string) => {
    if (stage === "working") return;
    if (!sampleText && !ready) {
      setError(e.missingInput); setStage("error"); notesRef.current?.focus(); return;
    }
    setStage("working"); setItems([]); setEditingId(null); setError(""); setGraded(false); setAnswers({});
    try {
      const text = sampleText ?? notes;
      setPhase(L.parsing); await pause();
      await new Promise<void>((resolve) => setTimeout(resolve, 30));
      setPhase(L.writing); await pause();
      const generated = generateMatching(text, Number(count));
      setItems(generated.items); setSourceText(text); setSourceWords(generated.words); setStage("result");
      setTimeout(() => resultRef.current?.scrollIntoView({ behavior: "auto", block: "start" }), 60);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "";
      setError(cause instanceof MatchingError
        ? message === "source_too_short" ? L.tooShort : message === "no_pairs" ? L.noPairs : message === "too_few_pairs" ? L.tooFew : L.generic
        : L.generic);
      setStage("error");
    }
  };

  const update = (id: string, patch: Partial<MatchItem>) => {
    setItems(items.map((item) => item.id === id ? { ...item, ...patch } : item));
    setGraded(false);
  };
  const remove = (id: string) => {
    setItems(items.filter((item) => item.id !== id));
    setGraded(false); setEditingId(null);
    const next = { ...answers };
    delete next[id];
    setAnswers(next);
  };
  const startOver = () => {
    setItems([]); setNotes(""); setAnswers({}); setGraded(false); setEditingId(null); setStage("idle"); setError(""); notesRef.current?.focus();
  };

  const correctCount = items.filter((item) => answerMatches(answers[item.id] ?? "", item.term)).length;
  const unanswered = items.filter((item) => !(answers[item.id] ?? "").trim()).length;
  const toolState: "idle" | "working" | "success" | "error" = stage === "result" || stage === "error" ? (stage === "error" ? "error" : "success") : stage;
  const errorCode = (message: string): string => {
    if (message === e.missingInput) return "missing_input";
    if (message === L.tooShort) return "source_too_short";
    if (message === L.noPairs) return "no_pairs";
    if (message === L.tooFew) return "too_few_pairs";
    return "generic";
  };

  const print = () => { track("export", { format: "print" }); window.print(); };

  return (
    <ToolFrame id={toolId} label={L.resultTitle} state={toolState} error={stage === "error" && error ? errorCode(error) : undefined}>
      <div data-capability="make-matching-quiz" data-operation="make-matching-quiz">
        <div className={items.length > 0 && stage !== "working" ? "quiz-input-step-complete" : "quiz-input-step"}>
          <div className="quiz-input-grid quiz-input-grid-single" inert={stage === "working"}>
            <div className="quiz-notes-field">
              <div className="ss-repel">
                <label htmlFor={`${toolId}-notes`}>{L.notes}</label>
                <div className="quiz-field-under"><span id={`${toolId}-notes-hint`}>{L.notesHint}</span><button className={!ready && stage !== "working" ? "secondary-button" : "quiet-action"} type="button" data-shipsite-example data-empty-quiz={empty ? "" : undefined} data-shipsite-example-credit="Original sample notes © AI Quiz Generator" onClick={() => { setNotes(sample); setItems([]); setError(""); setStage("idle"); void run(sample); }}>{L.sample}</button></div>
              </div>
              <textarea id={`${toolId}-notes`} ref={notesRef} data-tool-input="notes" value={notes} onChange={(event) => { setNotes(event.target.value); setItems([]); setError(""); setStage("idle"); }} placeholder="Paste your notes here, one pair per line: Term: definition…" rows={6} aria-describedby={`${toolId}-notes-hint`} />
            </div>
          </div>
          <details className="quiz-options" inert={stage === "working"}>
            <summary>{L.moreOptions}</summary>
            <div className="quiz-options-row">
              <label htmlFor={`${toolId}-count`}>{L.count}<select id={`${toolId}-count`} data-tool-input="question-count" value={count} onChange={(event) => setCount(event.target.value)}>{["5", "8", "10", "12", "16", "20"].map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
              <span>{L.countHint}</span>
            </div>
          </details>
          <div className="quiz-run-row">
            <button type="button" className="primary-button quiz-primary" data-action="generate" data-jtbd-action="make" aria-busy={stage === "working"} onClick={() => void run()}>{stage === "working" ? L.making : ready ? L.make : L.addInput}</button>
            <span className="quiz-privacy"><svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17"><path d="M7 10V7a5 5 0 0 1 10 0v3M5 10h14v10H5z" fill="none" stroke="currentColor" strokeWidth="1.7" /></svg>{L.localOnly}</span>
          </div>
        </div>
        {error && <p className="quiz-error" role="alert" data-error={error}>{error}</p>}
        {stage === "working" && <div className="quiz-working" role="status"><span>{phase}</span><div className="quiz-progress" role="progressbar" aria-label={L.progress} aria-valuemin={0} aria-valuemax={100} aria-valuenow={phase === L.parsing ? 45 : 85}><span style={{ width: phase === L.parsing ? "45%" : "85%" }} /></div></div>}

        {items.length > 0 && stage !== "working" && <div className="quiz-result" data-tool-output data-output={`${items.length}-pairs`} ref={resultRef}>
          <div className="quiz-result-heading"><div><span className="quiz-result-kicker">{fill(L.ready, { count: String(items.length) })}</span><h3>{L.resultTitle}</h3></div><span>{fill(L.sourceWords, { count: sourceWords.toLocaleString() })}</span></div>
          <div className="quiz-result-actions" role="group" aria-label={L.resultTitle}>
            <button className="secondary-button" type="button" data-shipsite-export="print" onClick={print}>{L.print}</button>
          </div>
          <ol className="tf-list">
            {items.map((item, index) => {
              const editing = editingId === item.id;
              const given = answers[item.id] ?? "";
              const state = !given.trim() ? "incomplete" : answerMatches(given, item.term) ? "correct" : "wrong";
              const flags = [item.termInDefinition, item.termInOtherDefinition, item.duplicateDefinition].some(Boolean);
              return (
                <li key={item.id} className="quiz-card tf-item">
                  <div className="quiz-card-meta"><span>{fill(L.questionOf, { current: String(index + 1), total: String(items.length) })}</span></div>
                  {editing ? (
                    <div className="quiz-edit-fields">
                      <label>{L.editDefinition}<textarea value={item.definition} rows={3} onChange={(event) => update(item.id, { definition: event.target.value })} /></label>
                      <label>{L.editTerm}<input type="text" value={item.term} onChange={(event) => update(item.id, { term: event.target.value })} /></label>
                      <label>{L.editSource}<textarea value={item.source} rows={3} onChange={(event) => update(item.id, { source: event.target.value })} /></label>
                    </div>
                  ) : <p className="quiz-question">{item.definition}</p>}
                  {!editing && flags && <ul className="match-flags">
                    {item.termInDefinition && <li>{L.flagTermInDefinition}</li>}
                    {item.termInOtherDefinition && <li>{L.flagTermInOther}</li>}
                    {item.duplicateDefinition && <li>{L.flagDuplicate}</li>}
                  </ul>}
                  <div className="match-answer-row">
                    <label htmlFor={`${toolId}-answer-${item.id}`}>{L.yourAnswer}</label>
                    <input id={`${toolId}-answer-${item.id}`} type="text" className="match-answer-input" autoComplete="off" value={given} onChange={(event) => { setAnswers({ ...answers, [item.id]: event.target.value }); setGraded(false); }} placeholder={L.prompt} />
                  </div>
                  {graded && <p className={`quiz-answer-state ${state === "correct" ? "is-correct" : "is-wrong"}`}>{state === "incomplete" ? L.incomplete : state === "correct" ? L.correct : `${L.incorrect} — ${L.answer}: ${item.term}`}</p>}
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
            <ol className="answer-key">{items.map((item, index) => <li key={item.id}><div><strong>{item.term}</strong><p>{item.definition}</p><p>{L.source}: {item.source}</p></div><span aria-hidden="true">{index + 1}</span></li>)}</ol>
          </section>
          <details className="quiz-more"><summary>Quiz actions</summary><div className="quiz-more-row"><button type="button" className="quiet-action" onClick={print}>{L.print}</button><button type="button" className="quiet-action" onClick={startOver}>{L.startOver}</button></div></details>
        </div>}
        {items.length > 0 && stage !== "working" && createPortal(<article className="quiz-print">
          <h2>{L.printTitle}</h2>
          <p>{L.printTag}</p>
          <ol>{items.map((item) => <li key={item.id}><div>{item.definition}</div><div className="match-print-line">{L.answer}: ______________________________</div></li>)}</ol>
          <section>
            <h2>{L.answerKey}</h2>
            <ol>{items.map((item) => <li key={item.id}><strong>{item.term}</strong><p>{item.definition}</p><p>{L.source}: {item.source}</p></li>)}</ol>
          </section>
        </article>, document.body)}
      </div>
    </ToolFrame>
  );
}
