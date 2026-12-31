/**
 * True or false items from a passage of notes, computed in the browser.
 *
 * Every item is one statement, its answer, and the sentence of the visitor's
 * own text that proves the answer:
 *   - a true item is a sentence of the notes, kept word for word;
 *   - a false item is that sentence with exactly one fact changed (a number,
 *     a direction word, or a negation), so the original sentence is the proof.
 *
 * The module is deterministic (no Math.random, no clock): the same text always
 * gives the same items, so the example a page renders on the server is the
 * example the browser computes after hydration.
 */

export type TrueFalseItem = {
  id: string;
  /** The statement the learner judges. */
  statement: string;
  /** true when the statement says what the source sentence says. */
  answer: boolean;
  /** The sentence of the notes that proves the answer, word for word. */
  source: string;
  /** For a false item: the words the notes use, and the words the statement uses instead. */
  change?: { from: string; to: string };
};

export type TrueFalseResult = {
  items: TrueFalseItem[];
  /** Sentences the notes hold that are long enough to make an item. */
  sentences: number;
  words: number;
};

export type TrueFalseErrorCode = "source_too_short" | "no_sentences" | "no_statements";

export class TrueFalseError extends Error {
  code: TrueFalseErrorCode;
  constructor(code: TrueFalseErrorCode) {
    super(code);
    this.name = "TrueFalseError";
    this.code = code;
  }
}

const MIN_WORDS = 6;
const MAX_WORDS = 45;
const MIN_SOURCE_WORDS = 12;

const ABBREVIATION = /\b(?:e\.g|i\.e|etc|vs|dr|mr|mrs|ms|prof|fig|no|st|approx|ca|al)\.$/i;
const LIST_MARKER = /^\s*(?:[-*•‣▪–—]|\d+[.)])\s+/;
const SENTENCE_END = /(?<=[.!?])\s+/;
const HAS_LETTER = /\p{L}/u;

/** Whitespace-insensitive form used to look a sentence up in the notes. */
export function normalize(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

function hash(text: string): number {
  let value = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
}

function words(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** Sentences of the notes: one per line or bullet, split on . ! ? and kept whole. */
export function splitSentences(text: string): string[] {
  const sentences: string[] = [];
  for (const block of text.replace(/\r/g, "").split(/\n+/)) {
    const line = block.replace(LIST_MARKER, "").replace(/\s+/g, " ").trim();
    if (!line) continue;
    const parts: string[] = [];
    for (const part of line.split(SENTENCE_END)) {
      const piece = part.trim();
      if (!piece) continue;
      if (parts.length && ABBREVIATION.test(parts[parts.length - 1])) {
        parts[parts.length - 1] = `${parts[parts.length - 1]} ${piece}`;
      } else {
        parts.push(piece);
      }
    }
    sentences.push(...parts);
  }
  return sentences;
}

function usable(sentence: string): boolean {
  const count = words(sentence);
  return count >= MIN_WORDS && count <= MAX_WORDS && HAS_LETTER.test(sentence) && /[.!?]$/.test(sentence);
}

/** The statement form of a sentence: a capital letter to start, a full stop to end. */
function statementForm(sentence: string): string {
  const trimmed = sentence.replace(/\s+/g, " ").trim();
  const capitalized = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(capitalized) ? capitalized : `${capitalized}.`;
}

// Pairs that keep a sentence grammatical when one word is swapped for the other.
const SWAPS: Record<string, string> = {
  more: "less", less: "more", most: "fewest", fewest: "most", many: "few", few: "many",
  larger: "smaller", smaller: "larger", largest: "smallest", smallest: "largest",
  faster: "slower", slower: "faster", fastest: "slowest", slowest: "fastest",
  higher: "lower", lower: "higher", highest: "lowest", lowest: "highest",
  longer: "shorter", shorter: "longer", longest: "shortest", shortest: "longest",
  heavier: "lighter", lighter: "heavier", harder: "softer", softer: "harder",
  hotter: "colder", colder: "hotter", warmer: "cooler", cooler: "warmer",
  increase: "decrease", increases: "decreases", increased: "decreased", decreasing: "increasing",
  before: "after", after: "before", first: "last", last: "first", earliest: "latest", latest: "earliest",
  always: "never", never: "always", all: "none", none: "all", every: "no",
  above: "below", below: "above", inside: "outside", outside: "inside", within: "beyond",
  north: "south", south: "north", east: "west", west: "east", left: "right", right: "left",
  up: "down", down: "up", rise: "fall", rises: "falls", rose: "fell", rising: "falling",
  positive: "negative", negative: "positive", absorb: "release", absorbs: "releases", absorbed: "released",
  attract: "repel", attracts: "repels", create: "destroy", creates: "destroys", produces: "consumes",
  can: "cannot", cannot: "can", begins: "ends", begin: "end", started: "stopped",
  one: "three", two: "five", three: "seven", four: "six", five: "two", six: "four", seven: "three",
  eight: "six", nine: "four", ten: "five", twelve: "eight", twenty: "fifty", fifty: "twenty",
  hundred: "thousand", thousand: "hundred", million: "billion", billion: "million",
  second: "fourth", third: "first", fourth: "second",
};

// Verbs "not" follows directly; "has"/"have" are left out because "has not an"
// is not English.
const NEGATABLE = new Set(["is", "are", "was", "were", "can", "will", "does", "do", "did", "must", "should", "would"]);

type Mutation = { statement: string; from: string; to: string };

function matchCase(original: string, replacement: string): string {
  if (original.toUpperCase() === original && /[A-Z]/.test(original)) return replacement.toUpperCase();
  if (original.charAt(0).toUpperCase() === original.charAt(0) && /[a-z]/.test(original.charAt(1) ?? "")) {
    return replacement.charAt(0).toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

function otherNumber(value: number, hasFraction: boolean): number {
  if (hasFraction) return Math.round((value + 1) * 10) / 10;
  if (value < 10) return value + 2;
  if (value < 100) return value + 10;
  const next = Math.round(value * 1.5);
  return next === value ? value + 1 : next;
}

function numberToken(token: string): { value: number; fraction: boolean; comma: boolean } | null {
  const match = /^([\d][\d,]*)(\.\d+)?$/.exec(token);
  if (!match) return null;
  const comma = match[1].includes(",");
  const value = Number(match[1].replace(/,/g, "") + (match[2] ?? ""));
  return Number.isFinite(value) ? { value, fraction: Boolean(match[2]), comma } : null;
}

function formatNumber(value: number, fraction: boolean, comma: boolean): string {
  if (fraction) return value.toFixed(1);
  const digits = String(Math.round(value));
  return comma ? digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",") : digits;
}

/** Every place a sentence can be made false by changing one fact. */
function mutations(sentence: string): Mutation[] {
  const tokens = sentence.split(" ");
  const found: Mutation[] = [];
  tokens.forEach((token, index) => {
    const match = /^([^A-Za-z0-9]*)([A-Za-z0-9.,]+)([^A-Za-z0-9]*)$/.exec(token);
    if (!match) return;
    const [, lead, core, tail] = match;
    const lower = core.toLowerCase();
    const replace = (next: string): Mutation => {
      const swapped = tokens.slice();
      swapped[index] = `${lead}${next}${tail}`;
      return { statement: swapped.join(" "), from: core, to: next };
    };
    const number = numberToken(core);
    if (number && number.value > 0) {
      const next = formatNumber(otherNumber(number.value, number.fraction), number.fraction, number.comma);
      if (next !== core) found.push(replace(next));
      return;
    }
    const swap = SWAPS[lower];
    if (swap && swap !== lower) {
      found.push(replace(matchCase(core, swap)));
      return;
    }
    if (NEGATABLE.has(lower)) {
      const negated = tokens.slice();
      negated.splice(index + 1, 0, "not");
      found.push({ statement: negated.join(" "), from: core, to: `${core} not` });
    }
  });
  return found;
}

function pickMutation(sentence: string): Mutation | null {
  const options = mutations(sentence);
  if (!options.length) return null;
  // Deterministic choice, and never the first word of the sentence: changing it
  // often changes the subject rather than a fact.
  const usableOptions = options.filter((option) => !option.statement.startsWith(option.from));
  const pool = usableOptions.length ? usableOptions : options;
  return pool[hash(sentence) % pool.length];
}

/** Order by a stable hash of the sentence so items are mixed but repeatable. */
function shuffled<T extends { text: string }>(list: T[]): T[] {
  return list
    .map((entry, index) => ({ entry, key: hash(`${entry.text}#${index}`) }))
    .sort((a, b) => a.key - b.key)
    .map(({ entry }) => entry);
}

/**
 * True or false items from the notes. `count` is the number of items wanted;
 * the notes may hold fewer usable sentences, and then every usable sentence
 * becomes one item.
 */
export function generateTrueFalse(text: string, count: number): TrueFalseResult {
  const trimmed = String(text ?? "").trim();
  const total = words(trimmed);
  if (total < MIN_SOURCE_WORDS) throw new TrueFalseError("source_too_short");
  const all = splitSentences(trimmed);
  if (!all.length) throw new TrueFalseError("no_sentences");
  const candidates = shuffled(all.filter(usable).map((sentence) => ({ text: sentence })));
  if (!candidates.length) throw new TrueFalseError("no_statements");

  // One item per sentence: the sentences take turns being true and false, and
  // a sentence that cannot be changed fairly (no number, direction or verb to
  // turn) is always a true item.
  const items: TrueFalseItem[] = [];
  const wanted = Math.max(1, Math.min(40, Math.floor(count) || 1));
  for (const candidate of candidates) {
    if (items.length >= wanted) break;
    const sentence = candidate.text;
    const mutation = pickMutation(sentence);
    const useTrue = !mutation || items.length % 2 === 0;
    if (useTrue) {
      items.push({ id: `tf-${items.length}-${hash(sentence)}`, statement: statementForm(sentence), answer: true, source: sentence });
    } else {
      items.push({ id: `tf-${items.length}-${hash(sentence)}`, statement: statementForm(mutation.statement), answer: false, source: sentence, change: { from: mutation.from, to: mutation.to } });
    }
  }
  if (!items.length) throw new TrueFalseError("no_statements");
  return { items, sentences: all.length, words: total };
}

/** Whether the item's source sentence is still in the notes word for word. */
export function sourceIsInNotes(source: string, notes: string): boolean {
  return normalize(notes).includes(normalize(source));
}
