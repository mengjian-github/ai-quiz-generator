export type QuizQuestionType = "cloze" | "term-definition";

export type QuizQuestion = {
  id: string;
  type: QuizQuestionType;
  prompt: string;
  answer: string;
  acceptedAnswers: string[];
  source: string;
};

export type Quiz = {
  title: string;
  questions: QuizQuestion[];
  sourceWords: number;
};

const STOP_WORDS = new Set(`a an and are as at be been being but by can could did do does for from had has have he her hers him his how i if in into is it its itself me more most my no not of on or our ours she should so some such than that the their theirs them themselves then there these they this those to too under until up very was we were what when where which while who whom why will with would you your yours about after again against all am any because before below between both during each few further here itself just many only other out over own same she should down off once`.split(" "));

function cleanSpace(value: string): string {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/[\t ]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

function splitSentences(source: string): string[] {
  return cleanSpace(source)
    .split(/(?<=[.!?][\"'”’)]?)\s+|\n+/)
    .map((part) => part.replace(/^[•*\-–—\d.)\s]+/, "").trim())
    .filter((part) => part.length >= 24 && /[a-zA-Z]{3}/.test(part));
}

function properTerm(subject: string): string {
  const cleaned = subject.replace(/^[\"'“‘]+|[\"'”’]+$/g, "").trim();
  const proper = cleaned.match(/\b([A-Z][a-zA-Z0-9-]+(?:\s+[A-Z][a-zA-Z0-9-]+)*)\b/);
  if (proper && !["The", "This", "That", "There", "These", "They", "It", "A", "An"].includes(proper[1])) return proper[1];
  return cleaned.replace(/^(?:the|a|an)\s+/i, "").replace(/^(?:planet|concept|term|process)\s+/i, "").trim();
}

function wordsIn(sentence: string): string[] {
  return sentence.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? [];
}

function keywords(sentence: string): string[] {
  const words = wordsIn(sentence);
  const candidates: { word: string; score: number; index: number }[] = [];
  // Multi-word proper phrases ("Peruvian Andes", "South America") are the
  // strongest cloze answers: they name one thing, so blank the whole phrase.
  const phrase = /\b[A-Z][a-zA-Z0-9'-]+(?:\s+(?:of\s+|the\s+)?[A-Z][a-zA-Z0-9'-]+)+\b/g;
  for (const match of sentence.matchAll(phrase)) {
    const text = match[0].replace(/\s+/g, " ").replace(/^(?:The|Its|Their|Your|Our|His|Her|This|That) /, "").trim();
    if (text.length > 64 || STOP_WORDS.has(text.toLocaleLowerCase())) continue;
    candidates.push({ word: text, score: 40 + Math.min(text.length, 20), index: match.index ?? 0 });
  }
  words.forEach((word, index) => {
    const bare = word.replace(/^['’]|['’]$/g, "");
    const lower = bare.toLocaleLowerCase();
    if (bare.length < 5 || STOP_WORDS.has(lower) || /^\d+$/.test(bare)) return;
    let score = Math.min(bare.length, 14);
    if (/^[A-Z]/.test(bare)) score += index > 0 ? 12 : 8;
    if (/(?:ed|ing|ly)$/i.test(bare)) score -= 7;
    if (/^(?:underneath|above|around|below|before|between|through|without|inside|outside|across|beyond|against|while|although|among|along|including|within)$/i.test(bare)) return;
    if (/\d/.test(bare)) score += 2;
    candidates.push({ word: bare, score, index });
  });
  return candidates.sort((a, b) => b.score - a.score || a.index - b.index).map((entry) => entry.word);
}

function hashSeed(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function shuffleItems<T>(items: T[], seedText: string): T[] {
  let seed = hashSeed(seedText) || 1;
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    seed += 0x6d2b79f5;
    let value = seed;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    const random = ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    const target = Math.floor(random * (index + 1));
    [result[index], result[target]] = [result[target], result[index]];
  }
  return result;
}

function makeCloze(sentence: string, usedAnswers: Set<string>): QuizQuestion | null {
  for (const keyword of keywords(sentence)) {
    const key = keyword.toLocaleLowerCase();
    if (usedAnswers.has(key)) continue;
    const expression = new RegExp(`\\b${keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
    if (!expression.test(sentence)) continue;
    const prompt = sentence.replace(expression, "_____");
    if (prompt === sentence) continue;
    usedAnswers.add(key);
    return {
      id: "",
      type: "cloze",
      prompt: `Complete the passage: ${prompt}`,
      answer: keyword,
      acceptedAnswers: [keyword, keyword.toLocaleLowerCase()],
      source: sentence,
    };
  }
  return null;
}

function makeDefinition(sentence: string, usedAnswers: Set<string>): QuizQuestion | null {
  // "Term: definition" lists (glossary lines) are a first-class input shape:
  // a plain colon line reads as term plus definition with no linking verb needed.
  const colonMatch = sentence.match(/^[\u201c"']?([A-Za-z][A-Za-z0-9'’ -]{1,71})\s*:\s+(.{12,300}?)[.!?]?["\u201d'’]?$/);
  if (colonMatch) {
    const answer = properTerm(colonMatch[1]);
    const normalized = answer.toLocaleLowerCase();
    if (answer.length >= 3 && answer.length <= 64 && !usedAnswers.has(normalized) && !STOP_WORDS.has(normalized)) {
      usedAnswers.add(normalized);
      return {
        id: "",
        type: "term-definition",
        prompt: `Which term matches this definition? ${colonMatch[2].trim()}`,
        answer,
        acceptedAnswers: [answer, colonMatch[1].trim()],
        source: sentence,
      };
    }
    return null;
  }
  const match = sentence.match(/^[“\"']?(.{2,72}?)\s+(?:is|are|refers to|means|describes)\s+(.{12,300}?)[.!?][\"'”’]?$/i);
  if (!match) return null;
  const answer = properTerm(match[1]);
  const normalized = answer.toLocaleLowerCase();
  if (answer.length < 3 || answer.length > 64 || usedAnswers.has(normalized)) return null;
  if (STOP_WORDS.has(normalized) || /^(?:its|their|my|your|our|his|her|these|those|this|that|there|it)\b/i.test(match[1].trim())) return null;
  usedAnswers.add(normalized);
  return {
    id: "",
    type: "term-definition",
    prompt: `Which term matches this definition? ${match[2].trim()}`,
    answer,
    acceptedAnswers: [answer, match[1].trim()],
    source: sentence,
  };
}

/** Generate a complete local quiz. No network request or AI service is used. */
export function generateQuiz(source: string, requestedCount = 8, shuffle = false, title = "Practice quiz"): Quiz {
  const cleaned = cleanSpace(source);
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (cleaned.length < 30 || words.length < 5) throw new Error("source_too_short");
  const sentences = splitSentences(cleaned);
  if (!sentences.length) throw new Error("no_sentences");
  const count = Math.max(1, Math.min(50, Math.round(requestedCount) || 8));
  const usedAnswers = new Set<string>();
  const questions: QuizQuestion[] = [];

  // Prefer true term-definition statements, then fill with source-grounded cloze.
  for (const sentence of sentences) {
    if (questions.length >= count) break;
    const question = makeDefinition(sentence, usedAnswers);
    if (question) questions.push(question);
  }
  for (const sentence of sentences) {
    if (questions.length >= count) break;
    const question = makeCloze(sentence, usedAnswers);
    if (question) questions.push(question);
  }
  // Repetition is preferable to losing a short note's only useful sentence,
  // but each item still has its own answer and source passage.
  if (!questions.length) {
    const fallback = sentences.map((sentence) => makeCloze(sentence, new Set())).find(Boolean);
    if (fallback) questions.push(fallback);
  }
  // A short note with fewer sentences than the requested count still earns a
  // full quiz: later passes reuse each sentence's next-strongest keywords.
  while (questions.length < count) {
    let added = false;
    for (const sentence of sentences) {
      if (questions.length >= count) break;
      const question = makeCloze(sentence, usedAnswers);
      if (question) { questions.push(question); added = true; }
    }
    if (!added) break;
  }
  if (!questions.length) throw new Error("no_keywords");

  const finalQuestions = (shuffle ? shuffleItems(questions, cleaned) : questions).slice(0, count).map((question, index) => ({
    ...question,
    id: `q-${index + 1}`,
  }));
  return { title, questions: finalQuestions, sourceWords: words.length };
}

export function normalizeAnswer(value: string): string {
  return value.toLocaleLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim();
}

export function isAnswerCorrect(question: QuizQuestion, answer: string): boolean {
  const normalized = normalizeAnswer(answer);
  return /[\p{L}\p{N}]/u.test(normalized) && question.acceptedAnswers.some((accepted) => normalizeAnswer(accepted) === normalized);
}

export function escapePdfText(value: string): string {
  // jsPDF's built-in Helvetica covers the English product copy and Latin notes.
  return value.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[–—]/g, "-").replace(/…/g, "...");
}
