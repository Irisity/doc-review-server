import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  anchorLines,
  placeSelection,
  reanchor,
  type Anchor,
  type AnchorStatus,
  type RevisionText,
} from '../src/anchoring/anchor';
import type { LineRange } from '../src/format';
import type { FormatPlugin } from '../src/format';
import { markdownFormat } from '../src/markdown/plugin';

// The anchoring check the design's Testing section describes. It places
// anchors on sentences and short phrases of one version of a document,
// re-anchors them on the next version without hints, and judges each result
// by git's own diff of the two versions, so the code under test never judges
// itself:
//
// - An anchor in lines that no change touched belongs where git's diff
//   carries those lines, on the same quote.
// - An anchor in lines that a change touched belongs inside the new lines of
//   the changes that touched it, or nowhere. On its own words unchanged, it
//   may also sit inside the new lines of any other change, because git's diff
//   shows a moved paragraph as one change that removes it and another that
//   adds it. Case and punctuation at the quote's ends don't count as a
//   change of words here, because a moved heading often changes both.
// - On its own words unchanged, an anchor whose quote appears exactly once in
//   each version is right wherever it lands, because no other copy exists.
//   This covers text without a source span, which the rules above judge by
//   the lines of a whole block, such as a table.

/** One hunk of `git diff --unified=0`, as line numbers counted from 1. */
interface Hunk {
  /** The first old line the hunk removes, or for an insertion the line it follows. */
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
}

export interface WrongPlacement {
  pair: string;
  quote: string;
  oldLines: LineRange;
  status: AnchorStatus;
  newLines: LineRange | null;
  newQuote: string;
  reason: string;
}

export interface CheckResult {
  anchors: number;
  placed: number;
  moved: number;
  orphaned: number;
  /** Anchors in untouched lines that re-anchoring orphaned. They land on no wrong text. */
  lostInUnchangedText: number;
  wrong: WrongPlacement[];
}

export function emptyResult(): CheckResult {
  return { anchors: 0, placed: 0, moved: 0, orphaned: 0, lostInUnchangedText: 0, wrong: [] };
}

export function addResults(total: CheckResult, more: CheckResult): void {
  total.anchors += more.anchors;
  total.placed += more.placed;
  total.moved += more.moved;
  total.orphaned += more.orphaned;
  total.lostInUnchangedText += more.lostInUnchangedText;
  total.wrong.push(...more.wrong);
}

/**
 * Recently rendered revisions by source. Consecutive pairs of one document
 * share a version, so this saves rendering it twice.
 */
const recent = new Map<string, RevisionText>();

function revision(source: string, format: FormatPlugin): RevisionText {
  const key = `${format.name}:${source}`;
  const cached = recent.get(key);
  if (cached) return cached;
  const normalized = format.normalize(source);
  const result = {
    source: normalized,
    rendered: format.render(normalized).rendered,
    readQuote: format.readQuote,
  };
  recent.set(key, result);
  if (recent.size > 4) recent.delete(recent.keys().next().value!);
  return result;
}

/** The most anchors one pair places, spread evenly over its candidates. */
const MAX_ANCHORS_PER_PAIR = 30;

/**
 * A quote's words, for comparing two quotes: case, runs of whitespace and
 * punctuation at either end don't count.
 */
function words(quote: string): string {
  return quote
    .toLowerCase()
    .split(/\s+/)
    .join(' ')
    .replace(/^[\p{P}\s]+|[\p{P}\s]+$/gu, '');
}

/**
 * The sentences of a rendered text outside diagrams, and a short phrase from
 * the middle of every third sentence, as ranges of the text.
 */
function anchorRanges(revision: RevisionText): { start: number; end: number }[] {
  const { text, diagrams } = revision.rendered;
  const ranges: { start: number; end: number }[] = [];
  const sentence = /[^\s.!?][^\n.!?]{18,298}[.!?]?/g;
  let count = 0;
  for (const match of text.matchAll(sentence)) {
    const start = match.index;
    const end = start + match[0].trimEnd().length;
    if (diagrams.some((d) => start < d.end && end > d.start)) continue;
    if (match[0].split(/\s+/).length < 4) continue;
    ranges.push({ start, end });
    if (count++ % 3 === 0) {
      const words = [...match[0].matchAll(/\S+/g)];
      const from = Math.floor(words.length / 2) - 1;
      const first = words[from];
      const last = words[from + 2];
      if (first && last)
        ranges.push({ start: start + first.index, end: start + last.index + last[0].length });
    }
  }
  if (ranges.length <= MAX_ANCHORS_PER_PAIR) return ranges;
  const step = ranges.length / MAX_ANCHORS_PER_PAIR;
  return Array.from({ length: MAX_ANCHORS_PER_PAIR }, (_, i) => ranges[Math.floor(i * step)]);
}

/** The hunks of git's diff between two texts. */
function gitHunks(before: string, after: string): Hunk[] {
  const folder = mkdtempSync(join(tmpdir(), 'anchoring-'));
  try {
    writeFileSync(join(folder, 'before'), before);
    writeFileSync(join(folder, 'after'), after);
    let out = '';
    try {
      execFileSync('git', ['diff', '--no-index', '--unified=0', '--no-color', 'before', 'after'], {
        cwd: folder,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
      });
    } catch (error) {
      // git diff exits with 1 when the files differ.
      const failed = error as { status?: number; stdout?: string };
      if (failed.status !== 1) throw error;
      out = failed.stdout ?? '';
    }
    const hunks: Hunk[] = [];
    for (const match of out.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
      hunks.push({
        oldStart: Number(match[1]),
        oldCount: match[2] === undefined ? 1 : Number(match[2]),
        newStart: Number(match[3]),
        newCount: match[4] === undefined ? 1 : Number(match[4]),
      });
    }
    return hunks;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Whether a hunk changes any of `lines`, or inserts lines between two of them. */
function touches(hunk: Hunk, lines: LineRange): boolean {
  if (hunk.oldCount === 0) return hunk.oldStart >= lines.start && hunk.oldStart < lines.end;
  return hunk.oldStart <= lines.end && hunk.oldStart + hunk.oldCount - 1 >= lines.start;
}

/** Where git's diff carries untouched `lines`. */
function shift(hunks: Hunk[], lines: LineRange): LineRange {
  let delta = 0;
  for (const hunk of hunks) {
    const before =
      hunk.oldCount === 0
        ? hunk.oldStart < lines.start
        : hunk.oldStart + hunk.oldCount - 1 < lines.start;
    if (before) delta += hunk.newCount - hunk.oldCount;
  }
  return { start: lines.start + delta, end: lines.end + delta };
}

/** Place anchors on `beforeSource`, re-anchor them on `afterSource`, and judge each one. */
export function checkPair(
  name: string,
  beforeSource: string,
  afterSource: string,
  threshold?: number,
  format: FormatPlugin = markdownFormat,
): CheckResult {
  const result = emptyResult();
  const before = revision(beforeSource, format);
  const after = revision(afterSource, format);
  const hunks = gitHunks(before.source, after.source);
  const { text } = before.rendered;
  for (const range of anchorRanges(before)) {
    const quote = text.slice(range.start, range.end);
    const anchor = placeSelection(before, {
      quote,
      prefix: text.slice(Math.max(0, range.start - 40), range.start),
      suffix: text.slice(range.end, range.end + 40),
      offset: range.start,
    });
    const oldLines = anchor && anchorLines(anchor, before);
    if (!anchor || !oldLines || anchor.range?.start !== range.start) continue;
    result.anchors++;
    const moved: Anchor = reanchor({ anchor, revision: before }, after, {
      approximate: true,
      threshold,
    });
    result[moved.status]++;
    const newLines = anchorLines(moved, after);
    const touching = hunks.filter((hunk) => touches(hunk, oldLines));
    const wrong = (reason: string) =>
      result.wrong.push({
        pair: name,
        quote,
        oldLines,
        status: moved.status,
        newLines,
        newQuote: moved.quote,
        reason,
      });
    if (touching.length === 0) {
      if (moved.status === 'orphaned') {
        result.lostInUnchangedText++;
        continue;
      }
      const expected = shift(hunks, oldLines);
      if (!newLines || newLines.start !== expected.start || newLines.end !== expected.end) {
        wrong(`untouched text belongs on lines ${expected.start}-${expected.end}`);
      } else if (moved.quote !== quote) {
        wrong('untouched text belongs on the same quote');
      }
      continue;
    }
    if (moved.status === 'orphaned') continue;
    const insideOf = (candidates: Hunk[]) =>
      newLines !== null &&
      candidates.some(
        (hunk) =>
          hunk.newCount > 0 &&
          newLines.start >= hunk.newStart &&
          newLines.end <= hunk.newStart + hunk.newCount - 1,
      );
    // A paragraph that moved shows in git's diff as one change that removes
    // it and another that adds it, so the same words may sit in the new lines
    // of any change, even when the move changed their case or punctuation.
    // Words that appear once in each version can't land on a wrong copy.
    const sameWords = words(moved.quote) === words(quote);
    const unique = (t: string) =>
      t.indexOf(quote) !== -1 && t.indexOf(quote) === t.lastIndexOf(quote);
    const onlyCopy = sameWords && unique(before.rendered.text) && unique(after.rendered.text);
    if (!insideOf(touching) && !(sameWords && insideOf(hunks)) && !onlyCopy) {
      wrong('rewritten text belongs inside the new lines of the change that replaced it');
    }
  }
  return result;
}
