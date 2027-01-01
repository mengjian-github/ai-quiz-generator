export type MatchItem = {
  id: string;
  term: string;
  definition: string;
  source: string;
  /** The definition includes the term itself, so the prompt gives the answer away. */
  termInDefinition: boolean;
  /** Another definition in the set mentions this term, so one clue fits two answers. */
  termInOtherDefinition: boolean;
  /** Another term in the set has the same definition. */
  duplicateDefinition: boolean;
};

export type MatchResult = {
  items: MatchItem[];
  words: number;
  skipped: number;
};

export class MatchingError extends Error {}

const MAX_TERM_WORDS = 6;
const MIN_DEFINITION_WORDS = 4;

function cleanLine(line: string): string {
  return line
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "")
    .replace(/[*_`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function wordsIn(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9][a-z0-9'-]*/g) ?? [];
}

function normalise(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function containsTerm(text: string, term: string): boolean {
  const needle = normalise(term);
  if (!needle) return false;
  return ` ${normalise(text)} `.includes(` ${needle} `);
}

/** A stable order for the prompts so the same notes always produce the same quiz. */
function shuffleKey(id: string): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * Pull term-definition pairs out of notes.
 * Each pair is one line such as "Mitosis: cell division for growth and repair."
 * Colon, dash, en dash, em dash and "=" separators are accepted.
 */
export function generateMatching(text: string, limit = 20): MatchResult {
  const words = wordsIn(text).length;
  if (words < 12) throw new MatchingError("source_too_short");
  const seenTerms = new Set<string>();
  const raw: Array<{ term: string; definition: string; source: string }> = [];
  let skipped = 0;
  for (const original of text.split(/\r?\n/)) {
    const line = cleanLine(original);
    if (!line) continue;
    const match = line.match(/^(.{2,60}?)\s*(?::|–|—|\s-\s|=)\s*(.{8,})$/);
    if (!match) {
      if (/[:–—=]/.test(line)) skipped += 1;
      continue;
    }
    const term = match[1].trim().replace(/[.,;]$/, "");
    const definition = match[2].trim();
    const termWords = wordsIn(term);
    const definitionWords = wordsIn(definition);
    if (termWords.length === 0 || termWords.length > MAX_TERM_WORDS || definitionWords.length < MIN_DEFINITION_WORDS) {
      skipped += 1;
      continue;
    }
    if (term.length > 60 || /[.!?]$/.test(term) && termWords.length > 4) {
      skipped += 1;
      continue;
    }
    const key = normalise(term);
    if (seenTerms.has(key)) {
      skipped += 1;
      continue;
    }
    seenTerms.add(key);
    raw.push({ term, definition, source: line });
  }
  if (raw.length === 0) throw new MatchingError("no_pairs");
  if (raw.length < 3) throw new MatchingError("too_few_pairs");
  const capped = raw.slice(0, Math.max(3, Math.min(limit, 20)));
  const items: MatchItem[] = capped.map((pair, index) => ({
    id: `pair-${index + 1}`,
    term: pair.term,
    definition: pair.definition,
    source: pair.source,
    termInDefinition: containsTerm(pair.definition, pair.term),
    termInOtherDefinition: false,
    duplicateDefinition: false,
  }));
  for (const item of items) {
    item.termInOtherDefinition = items.some(
      (other) => other.id !== item.id && other.term !== item.term && containsTerm(other.definition, item.term),
    );
    item.duplicateDefinition = items.some(
      (other) => other.id !== item.id && normalise(other.definition) === normalise(item.definition),
    );
  }
  items.sort((a, b) => shuffleKey(a.id + a.term) - shuffleKey(b.id + b.term));
  return { items, words, skipped };
}

export function answerMatches(given: string, term: string): boolean {
  const a = normalise(given);
  const b = normalise(term);
  if (!a) return false;
  return a === b;
}

export function sourceIsInNotes(source: string, notes: string): boolean {
  return normalise(notes).includes(normalise(source));
}
