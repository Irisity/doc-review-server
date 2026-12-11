import { myersLineDiff } from './line-diff';

/** A word, a run of whitespace, or one other character, with where it starts in its text. */
export interface Token {
  text: string;
  start: number;
}

/** One step of a word diff, which keeps, removes or adds a run of tokens. */
export interface WordEdit {
  type: 'same' | 'removed' | 'added';
  /** The run's tokens in the old text: the kept or removed ones, or none for an added run. */
  old: Token[];
  /** The run's tokens in the new text: the kept or added ones, or none for a removed run. */
  new: Token[];
}

const TOKEN = /\s+|[\p{L}\p{N}\p{M}_]+|./gsu;

/**
 * Split `text` into words, runs of whitespace, and single other characters,
 * such as punctuation. A token never spans an offset in `breaks`, such as
 * where one block's text meets the next block's with no space between.
 * `breaks` must be in ascending order, so the scan reads each break once.
 */
export function tokenize(text: string, breaks: readonly number[] = []): Token[] {
  const tokens: Token[] = [];
  let next = 0;
  for (const match of text.matchAll(TOKEN)) {
    let start = match.index;
    const end = start + match[0].length;
    while (next < breaks.length && breaks[next] <= start) next++;
    while (next < breaks.length && breaks[next] < end) {
      const at = breaks[next++];
      if (at <= start) continue;
      tokens.push({ text: text.slice(start, at), start });
      start = at;
    }
    tokens.push({ text: text.slice(start, end), start });
  }
  return tokens;
}

function isSpace(token: Token): boolean {
  return /^\s/.test(token.text);
}

/**
 * A token as the diff compares it. Every run of whitespace compares equal, so
 * a paragraph whose line breaks moved, which renders the same, has no change.
 */
function key(token: Token): string {
  return isSpace(token) ? ' ' : token.text;
}

/** How many characters that aren't whitespace a run of tokens holds. */
function weight(tokens: readonly Token[]): number {
  let total = 0;
  for (const token of tokens) if (!isSpace(token)) total += token.text.length;
  return total;
}

/**
 * The most removed plus added tokens the diff searches for. Past it, the two
 * texts share too little for word marks to help, and the caller shows them as
 * a removed and an added block.
 */
export const MAX_WORD_EDITS = 4_000;

/**
 * The word diff of two texts, as runs of kept, removed and added tokens in
 * the order a reader meets them. Within a change, the removed run comes
 * before the added one. Returns null when the texts differ by more than
 * `MAX_WORD_EDITS` tokens.
 *
 * `oldBreaks` and `newBreaks` are offsets in each text where no token may
 * span, as `tokenize` describes. Each must be in ascending order. Whitespace
 * compares equal whatever it holds.
 * A short run of kept words
 * between two longer changes joins them into one change, so a rewritten
 * sentence reads as one removal and one addition, not as fragments.
 */
export function diffWords(
  oldText: string,
  newText: string,
  oldBreaks: readonly number[] = [],
  newBreaks: readonly number[] = [],
): WordEdit[] | null {
  const oldTokens = tokenize(oldText, oldBreaks);
  const newTokens = tokenize(newText, newBreaks);
  const lines = myersLineDiff(oldTokens.map(key), newTokens.map(key), MAX_WORD_EDITS);
  if (!lines) return null;
  const edits: WordEdit[] = [];
  for (const line of lines) {
    const type = line.type;
    const oldToken = line.oldLineNo !== undefined ? oldTokens[line.oldLineNo - 1] : undefined;
    const newToken = line.newLineNo !== undefined ? newTokens[line.newLineNo - 1] : undefined;
    let last = edits.at(-1);
    if (!last || last.type !== type) {
      last = { type, old: [], new: [] };
      edits.push(last);
    }
    if (oldToken && type !== 'added') last.old.push(oldToken);
    if (newToken && type !== 'removed') last.new.push(newToken);
  }
  return joinShortSameRuns(edits);
}

/** A change between two kept runs: what it removes and what it adds. */
interface Change {
  removed: Token[];
  added: Token[];
}

/**
 * Join two changes separated by a kept run that is only whitespace, or that
 * holds no more text than the larger side of each change. Repeat until no
 * pair qualifies. The rule follows diff-match-patch's semantic cleanup.
 */
function joinShortSameRuns(edits: WordEdit[]): WordEdit[] {
  // Each item is a kept run or a change, alternating.
  type Item = { same: WordEdit } | { change: Change };
  const items: Item[] = [];
  for (const edit of edits) {
    if (edit.type === 'same') {
      items.push({ same: edit });
      continue;
    }
    const last = items.at(-1);
    const change = last && 'change' in last ? last.change : { removed: [], added: [] };
    if (!last || !('change' in last)) items.push({ change });
    if (edit.type === 'removed') change.removed.push(...edit.old);
    else change.added.push(...edit.new);
  }

  let joined = true;
  while (joined) {
    joined = false;
    for (let i = 1; i + 1 < items.length; i++) {
      const before = items[i - 1];
      const same = items[i];
      const after = items[i + 1];
      if (!('change' in before) || !('same' in same) || !('change' in after)) continue;
      const kept = weight(same.same.old);
      const sideBefore = Math.max(weight(before.change.removed), weight(before.change.added));
      const sideAfter = Math.max(weight(after.change.removed), weight(after.change.added));
      if (kept > 0 && (kept > sideBefore || kept > sideAfter)) continue;
      before.change.removed.push(...same.same.old, ...after.change.removed);
      before.change.added.push(...same.same.new, ...after.change.added);
      items.splice(i, 2);
      joined = true;
      i--;
    }
  }

  const result: WordEdit[] = [];
  for (const item of items) {
    if ('same' in item) {
      result.push(item.same);
      continue;
    }
    if (item.change.removed.length > 0) {
      result.push({ type: 'removed', old: item.change.removed, new: [] });
    }
    if (item.change.added.length > 0) {
      result.push({ type: 'added', old: [], new: item.change.added });
    }
  }
  return result;
}
