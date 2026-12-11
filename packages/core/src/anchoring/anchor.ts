import search from 'approx-string-match';
import type { LineRange, RenderedText, SourceSpan, TracedBlock } from '../format';
import { sourceLines, sourceSpan } from '../source-span';
import { contextScore, findQuote, joinsWord, type TextRange } from './find-quote';
import { carrySpan, mapOffset, sourceChanges, type SourceChange } from './source-changes';

/**
 * How an anchor found its text in a revision:
 *
 * - `placed`: on the same words the comment was made on.
 * - `moved`: on text whose words changed, from the agent's hint or an
 *   approximate match.
 * - `orphaned`: nowhere in the revision.
 */
export type AnchorStatus = 'placed' | 'moved' | 'orphaned';

/** Where a comment sits in one revision, as the design's Anchoring section describes. */
export interface Anchor {
  /** The text the comment is about, or for an orphaned anchor the text it was about last. */
  quote: string;
  /** Up to `CONTEXT_LENGTH` characters of text right before the quote. */
  prefix: string;
  /** Up to `CONTEXT_LENGTH` characters of text right after the quote. */
  suffix: string;
  /**
   * The quote's range in the server's rendered text, or null for an orphaned
   * anchor. On a diagram, the range covers the label's line of code, or the
   * whole diagram's code when the label isn't found in it.
   */
  range: TextRange | null;
  /**
   * Where the quote came from in the source, or null when it can't be traced
   * or the anchor is orphaned. On a diagram, the whole fenced block.
   */
  span: SourceSpan | null;
  /** For a comment on a diagram, which diagram, counted from 0 in source order. */
  diagramIndex: number | null;
  status: AnchorStatus;
}

/** A revision's source with its rendered text. */
export interface RevisionText {
  source: string;
  rendered: RenderedText;
  /**
   * How the revision's format reads a quote copied from its source, which
   * is the format plugin's `readQuote`. Without it, a quote reads as
   * markdown.
   */
  readQuote?: (quote: string) => string[];
}

/** What the browser sends when a reviewer comments on selected text. */
export interface Selection {
  quote: string;
  /** The text right before the selection, in the browser's text. */
  prefix: string;
  /** The text right after the selection, in the browser's text. */
  suffix: string;
  /** Where the selection starts in the browser's text. */
  offset: number;
  /** Set when the selection is a label inside a diagram. */
  diagramIndex?: number;
}

/** The agent's hint for one comment: the comment's new text, or that its text is gone. */
export type AnchorHint = { quote: string } | 'removed';

/** How many characters of context an anchor keeps on each side. */
export const CONTEXT_LENGTH = 40;

/**
 * The lowest similarity at which step 5 accepts an approximate match. The
 * anchoring corpus test sets it to the lowest value at which no comment lands
 * on the wrong text. On the corpus of December 2026, 0.6 placed one comment
 * on wrong text and 0.7 placed none.
 */
export const APPROXIMATE_THRESHOLD = 0.7;

/** Step 5 skips a quote shorter than this, because a few errors change a short quote's meaning. */
export const MIN_APPROXIMATE_LENGTH = 12;

/**
 * Place a reviewer's selection on the server's rendered text of the revision
 * they read, or return null when the text holds no such quote.
 *
 * - Text outside diagrams is found by its quote, with the browser's context
 *   and offset choosing between repeats, and never inside a diagram's code.
 * - A label inside a diagram anchors to the diagram's fenced block, as the
 *   design's Comments on diagrams section describes. It returns null when
 *   the revision has no diagram with that index.
 */
export function placeSelection(revision: RevisionText, selection: Selection): Anchor | null {
  const { rendered } = revision;
  if (selection.diagramIndex !== undefined) {
    const diagram = rendered.diagrams[selection.diagramIndex];
    if (!diagram) return null;
    return diagramAnchor(rendered, selection.diagramIndex, selection, 'placed');
  }
  const match = findQuote(rendered.text, selection.quote, {
    prefix: selection.prefix,
    suffix: selection.suffix,
    hint: selection.offset,
    exclude: rendered.diagrams,
    readQuote: revision.readQuote,
  });
  return match && textAnchor(rendered, match, 'placed');
}

/** What `reanchor` carries an anchor from. */
export interface AnchorBase {
  /**
   * The comment's last anchor that wasn't orphaned. A comment that was
   * orphaned since gets its retry from this anchor.
   */
  anchor: Anchor;
  /** The revision that anchor belongs to. */
  revision: RevisionText;
}

export interface ReanchorOptions {
  /** The agent's hint for this comment, from `doc-review publish --anchors`. */
  hint?: AnchorHint;
  /**
   * Whether step 5, the approximate match, may place the anchor. It must be
   * false when the comment's latest anchor is orphaned, because approximate
   * matching from an old quote risks the wrong text.
   */
  approximate: boolean;
  /**
   * The lowest similarity step 5 accepts. It defaults to
   * `APPROXIMATE_THRESHOLD`, and the anchoring corpus test varies it to tune
   * that value.
   */
  threshold?: number;
  /** The source changes from the base revision to `next`, when the caller already has them. */
  changes?: readonly SourceChange[];
}

/**
 * Carry an anchor to a newer revision with the design's re-anchoring steps,
 * stopping at the first that finds the text:
 *
 * 1. Carry the source span through unchanged text.
 * 2. Use the agent's hint. A hint of `removed` orphans the anchor.
 * 3. and 4. Find the quote exactly, then with whitespace and formatting
 *    ignored, choosing between repeats by context. A comment on a diagram
 *    searches the new revision's diagrams for its label in their place.
 * 5. Find an approximate match near the old position, when allowed. Never
 *    for a diagram.
 * 6. Orphan the anchor.
 *
 * The base anchor must not be orphaned.
 */
export function reanchor(base: AnchorBase, next: RevisionText, options: ReanchorOptions): Anchor {
  const changes = options.changes ?? sourceChanges(base.revision.source, next.source);
  const anchor =
    base.anchor.diagramIndex !== null
      ? reanchorDiagram(base, next, changes, options)
      : reanchorText(base, next, changes, options);
  return anchor ?? orphan(base.anchor);
}

function reanchorText(
  base: AnchorBase,
  next: RevisionText,
  changes: readonly SourceChange[],
  options: ReanchorOptions,
): Anchor | null {
  const { anchor } = base;
  const { rendered } = next;

  // Step 1. The carried span must still render as the same quote, because a
  // change elsewhere, such as an emphasis that now closes earlier, can change
  // how untouched source renders.
  const carried = anchor.span && carrySpan(changes, anchor.span);
  if (carried) {
    const range = renderedRange(rendered, carried);
    if (range && rendered.text.slice(range.start, range.end) === anchor.quote) {
      return textAnchor(rendered, range, 'placed');
    }
  }

  // A change touched the anchor's text. Unchanged text in the new revision is
  // unchanged text of the old one too, which held other copies of the words
  // and never this anchor. So the anchor's new place must overlap the text
  // the changes wrote.
  const touched = anchor.span !== null && carried === null;
  const within = touched ? changedText(rendered, changes) : undefined;
  const context = {
    prefix: anchor.prefix,
    suffix: anchor.suffix,
    hint: mappedHint(base, next, changes),
    exclude: rendered.diagrams,
    readQuote: next.readQuote,
  };

  // Step 2. The agent's quote may name text anywhere, but a repeat inside the
  // changed text comes first. A hint whose quote the revision lacks falls
  // through to step 3.
  if (options.hint === 'removed') return null;
  if (options.hint) {
    const { quote } = options.hint;
    const match =
      findQuote(rendered.text, quote, { ...context, within }) ??
      findQuote(rendered.text, quote, context);
    if (match) return textAnchor(rendered, match, 'moved');
  }

  // Steps 3 and 4 find the same words, so a quote that started or ended on a
  // word boundary must still do so.
  const bounded = {
    start: !joinsWord(anchor.prefix.at(-1), anchor.quote[0]),
    end: !joinsWord(anchor.quote.at(-1), anchor.suffix[0]),
  };
  const match = findQuote(rendered.text, anchor.quote, { ...context, within, bounded });
  if (match) return textAnchor(rendered, match, 'placed');

  // Step 5.
  if (!options.approximate) return null;
  const replaced = touched
    ? writtenRanges(
        rendered,
        changes.filter((c) => touchesSpan(c, anchor.span!)),
      )
    : undefined;
  const threshold = options.threshold ?? APPROXIMATE_THRESHOLD;
  const approximate = approximateMatch(
    rendered,
    anchor,
    context.hint,
    bounded,
    replaced,
    threshold,
  );
  return approximate && textAnchor(rendered, approximate, 'moved');
}

/** Whether a change removes or replaces part of `span`, or inserts lines inside it. */
function touchesSpan(change: SourceChange, span: SourceSpan): boolean {
  if (change.oldStart === change.oldEnd) {
    return change.oldStart > span.start && change.oldStart < span.end;
  }
  return change.oldStart < span.end && change.oldEnd > span.start;
}

const changedTextCache = new WeakMap<readonly SourceChange[], WeakMap<RenderedText, TextRange[]>>();

/**
 * The ranges of the new rendered text that come from text the changes wrote,
 * in text order. A call with the same `changes` array and the same rendered
 * text returns the earlier result, because a publish passes one array for
 * every comment that shares a base. The caller must not change the result.
 */
function changedText(rendered: RenderedText, changes: readonly SourceChange[]): TextRange[] {
  let byText = changedTextCache.get(changes);
  if (!byText) changedTextCache.set(changes, (byText = new WeakMap()));
  let ranges = byText.get(rendered);
  if (!ranges) byText.set(rendered, (ranges = writtenRanges(rendered, changes)));
  return ranges;
}

/**
 * The ranges of `changedText`, computed afresh. The `changes` must come from
 * the line diff, in order and without overlap, so a binary search over the
 * written ones finds the change that holds a source offset. The rendered
 * text's source offsets need no order.
 */
function writtenRanges(rendered: RenderedText, changes: readonly SourceChange[]): TextRange[] {
  const written = changes.filter((c) => c.newEnd > c.newStart);
  const ranges: TextRange[] = [];
  const { sourceStart } = rendered;
  for (let i = 0; i < sourceStart.length; i++) {
    if (!isWritten(written, sourceStart[i])) continue;
    const last = ranges.at(-1);
    if (last && last.end === i) last.end = i + 1;
    else ranges.push({ start: i, end: i + 1 });
  }
  return ranges;
}

/** Whether source offset `at` lies in one of `written`, which are sorted by `newStart`. */
function isWritten(written: readonly SourceChange[], at: number): boolean {
  if (at < 0) return false;
  let low = 0;
  let high = written.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (written[mid].newStart <= at) low = mid + 1;
    else high = mid - 1;
  }
  return high >= 0 && at < written[high].newEnd;
}

function reanchorDiagram(
  base: AnchorBase,
  next: RevisionText,
  changes: readonly SourceChange[],
  options: ReanchorOptions,
): Anchor | null {
  const { anchor } = base;
  const { rendered } = next;

  // Step 1 carries the whole fenced block.
  const carried = anchor.span && carrySpan(changes, anchor.span);
  if (carried) {
    const index = rendered.diagrams.findIndex(
      (d) => d.span.start === carried.start && d.span.end === carried.end,
    );
    if (index !== -1) return diagramAnchor(rendered, index, anchor, 'placed');
  }

  const near = anchor.span ? mapOffset(changes, anchor.span.start) : 0;
  // As for text, a diagram that no change touched held other labels in the
  // old revision, never this comment's.
  const changed = (diagram: TracedBlock) =>
    changes.some(
      (c) =>
        c.newEnd > c.newStart && diagram.span.start < c.newEnd && diagram.span.end > c.newStart,
    );
  if (options.hint === 'removed') return null;
  if (options.hint) {
    const { quote } = options.hint;
    let index = nearestDiagramWithLabel(rendered, quote, near, changed);
    if (index === -1) index = nearestDiagramWithLabel(rendered, quote, near, () => true);
    if (index !== -1) return diagramAnchor(rendered, index, { ...anchor, quote }, 'moved');
  }
  // The label search takes the place of steps 3 and 4, and labels get no
  // approximate match.
  const index = nearestDiagramWithLabel(rendered, anchor.quote, near, changed);
  return index === -1 ? null : diagramAnchor(rendered, index, anchor, 'placed');
}

/** An anchor on `range` of the rendered text, with context and span taken from that text. */
function textAnchor(rendered: RenderedText, range: TextRange, status: AnchorStatus): Anchor {
  const { text } = rendered;
  return {
    quote: text.slice(range.start, range.end),
    prefix: text.slice(Math.max(0, range.start - CONTEXT_LENGTH), range.start),
    suffix: text.slice(range.end, range.end + CONTEXT_LENGTH),
    range: { start: range.start, end: range.end },
    span: sourceSpan(rendered, range.start, range.end),
    diagramIndex: null,
    status,
  };
}

/**
 * An anchor on a label of diagram `index`. It keeps the quote and context
 * it is given, which come from the browser's text of the drawn diagram.
 */
function diagramAnchor(
  rendered: RenderedText,
  index: number,
  label: { quote: string; prefix: string; suffix: string },
  status: AnchorStatus,
): Anchor {
  const diagram = rendered.diagrams[index];
  return {
    quote: label.quote,
    prefix: label.prefix,
    suffix: label.suffix,
    range: labelLine(rendered, diagram, label.quote) ?? { start: diagram.start, end: diagram.end },
    span: { ...diagram.span },
    diagramIndex: index,
    status,
  };
}

function orphan(anchor: Anchor): Anchor {
  return { ...anchor, range: null, span: null, status: 'orphaned' };
}

/**
 * The range of the line of code that holds `label` in a diagram, or null when
 * the code doesn't hold it. Node labels mostly appear word for word in the
 * code, such as `cli[doc-review CLI]`.
 */
function labelLine(rendered: RenderedText, diagram: TracedBlock, label: string): TextRange | null {
  const code = rendered.text.slice(diagram.start, diagram.end);
  const match = findQuote(code, label, { bounded: { start: true, end: true } });
  if (!match) return null;
  const lineStart = code.lastIndexOf('\n', match.start - 1) + 1;
  const newline = code.indexOf('\n', match.start);
  const lineEnd = newline === -1 ? code.length : newline;
  return { start: diagram.start + lineStart, end: diagram.start + lineEnd };
}

/**
 * The index of the diagram nearest source offset `near` that `eligible`
 * accepts and whose code holds `label`, or -1.
 */
function nearestDiagramWithLabel(
  rendered: RenderedText,
  label: string,
  near: number,
  eligible: (diagram: TracedBlock) => boolean,
): number {
  let best = -1;
  let bestDistance = Infinity;
  rendered.diagrams.forEach((diagram, index) => {
    if (!eligible(diagram) || !labelLine(rendered, diagram, label)) return;
    const distance = Math.abs(diagram.span.start - near);
    if (distance < bestDistance) {
      best = index;
      bestDistance = distance;
    }
  });
  return best;
}

/**
 * The rendered range that traces exactly to `span`, or null when no rendered
 * characters start and end there.
 */
function renderedRange(rendered: RenderedText, span: SourceSpan): TextRange | null {
  const start = rendered.sourceStart.indexOf(span.start);
  const last = rendered.sourceEnd.lastIndexOf(span.end);
  if (start === -1 || last < start) return null;
  return { start, end: last + 1 };
}

/**
 * Where the base anchor's text would sit in the next revision's rendered
 * text, as a hint for choosing between matches.
 */
function mappedHint(
  base: AnchorBase,
  next: RevisionText,
  changes: readonly SourceChange[],
): number {
  const { anchor, revision } = base;
  if (anchor.span) {
    const offset = mapOffset(changes, anchor.span.start);
    const at = firstRenderedAtOrAfter(next.rendered, offset);
    if (at !== -1) return at;
  }
  const old = anchor.range?.start ?? 0;
  const oldLength = Math.max(1, revision.rendered.text.length);
  return Math.round((old / oldLength) * next.rendered.text.length);
}

/** The first rendered character that comes from source offset `offset` or later, or -1. */
function firstRenderedAtOrAfter(rendered: RenderedText, offset: number): number {
  const { sourceStart } = rendered;
  for (let i = 0; i < sourceStart.length; i++) {
    if (sourceStart[i] >= offset) return i;
  }
  return -1;
}

/**
 * Step 5: the best approximate match of the anchor's quote near its old
 * place. That place is the text that replaced the anchor's own lines, or
 * without a source span a window around `hint`. Among the matches with the
 * fewest errors, the one whose surroundings agree best with the context wins,
 * then the one nearest the hint. A match must:
 *
 * - reach `threshold` similarity, counted as one minus errors per quote
 *   character;
 * - start and end on word boundaries wherever the quote did, so it never cuts
 *   a word in two;
 * - hold no more line breaks than the quote, so it never reaches into the next
 *   block, such as a heading or a table row.
 */
function approximateMatch(
  rendered: RenderedText,
  anchor: Anchor,
  hint: number,
  bounded: { start: boolean; end: boolean },
  replaced: readonly TextRange[] | undefined,
  threshold: number,
): TextRange | null {
  const { quote } = anchor;
  if (quote.length < MIN_APPROXIMATE_LENGTH) return null;
  let region: TextRange;
  if (replaced) {
    if (replaced.length === 0) return null;
    region = { start: replaced[0].start, end: replaced.at(-1)!.end };
  } else {
    const window = 2000 + 2 * quote.length;
    region = { start: hint - window, end: hint + quote.length + window };
  }
  // A match may reach a little past the region on either side.
  const from = Math.max(0, region.start - quote.length);
  const to = Math.min(rendered.text.length, region.end + quote.length);
  const maxErrors = Math.floor(quote.length * (1 - threshold));
  const context = { prefix: anchor.prefix, suffix: anchor.suffix };
  const quoteBreaks = lineBreaks(quote, { start: 0, end: quote.length });
  let best: TextRange | null = null;
  let bestScore = -1;
  let bestDistance = Infinity;
  for (const match of search(rendered.text.slice(from, to), quote, maxErrors)) {
    const range = { start: from + match.start, end: from + match.end };
    if (range.end <= range.start) continue;
    if (rendered.diagrams.some((d) => overlaps(range, d))) continue;
    if (replaced && !replaced.some((r) => overlaps(range, r))) continue;
    if (bounded.start && joinsWord(rendered.text[range.start - 1], rendered.text[range.start]))
      continue;
    if (bounded.end && joinsWord(rendered.text[range.end - 1], rendered.text[range.end])) continue;
    if (lineBreaks(rendered.text, range) > quoteBreaks) continue;
    const score = contextScore(rendered.text, range, context);
    const distance = Math.abs(range.start - hint);
    if (score > bestScore || (score === bestScore && distance < bestDistance)) {
      best = range;
      bestScore = score;
      bestDistance = distance;
    }
  }
  return best;
}

function lineBreaks(text: string, range: TextRange): number {
  let count = 0;
  for (
    let i = text.indexOf('\n', range.start);
    i !== -1 && i < range.end;
    i = text.indexOf('\n', i + 1)
  ) {
    count++;
  }
  return count;
}

function overlaps(a: TextRange, b: TextRange): boolean {
  return a.start < b.end && a.end > b.start;
}

/**
 * The source lines an anchor covers, as the agent's events give them, or null
 * for an orphaned anchor.
 *
 * - A comment on a diagram gives the line of code that holds its label, or the
 *   whole fenced block when the code doesn't hold it.
 * - A quote with a source span gives the span's lines.
 * - A quote without one gives the lines of the innermost annotated block
 *   that holds it, or of the nearest such block before it.
 */
export function anchorLines(anchor: Anchor, revision: RevisionText): LineRange | null {
  const { range } = anchor;
  if (anchor.status === 'orphaned' || range === null) return null;
  const { source, rendered } = revision;
  if (anchor.diagramIndex !== null) {
    const diagram = rendered.diagrams[anchor.diagramIndex];
    if (!diagram) return null;
    const line = labelLine(rendered, diagram, anchor.quote);
    const span = line && sourceSpan(rendered, line.start, line.end);
    return sourceLines(source, span ?? diagram.span);
  }
  if (anchor.span) return sourceLines(source, anchor.span);
  let block: TracedBlock | undefined;
  for (const candidate of rendered.blocks) {
    if (candidate.start > range.start) break;
    // Parents come before the blocks they hold, so the last block that holds
    // the quote's start is the innermost one.
    if (candidate.end > range.start || !block || block.end <= range.start) block = candidate;
  }
  return block && block.span.end > block.span.start ? sourceLines(source, block.span) : null;
}
