import { DIFF_UNIT_ATTRIBUTE } from '@doc-review/core';
import { DIFF_ADDED_ATTRIBUTE, DIFF_CHANGE_ATTRIBUTE } from './diff-marks';
import { DIFF_REMOVED_ATTRIBUTE } from './visible-text';

/**
 * The blocks a reader takes in as one paragraph. A mark belongs to the
 * nearest of them that holds it, so a change in a table cell belongs to its
 * row, and a change in a list item to that item.
 */
const PARAGRAPH_SELECTOR = [
  'p',
  'li',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'pre',
  'tr',
  'dt',
  'dd',
  'caption',
  'figcaption',
  'blockquote',
  'figure',
  'ul',
  'ol',
  'table',
].join(', ');

/**
 * The paragraph that holds a mark of the diff. A block the newer revision
 * removed is a paragraph of its own. A mark that no paragraph holds, such as
 * text straight inside a `div`, belongs to its diff unit, or else stands
 * alone.
 */
function paragraphOf(container: HTMLElement, mark: Element): Element {
  for (const selector of [
    `[${DIFF_REMOVED_ATTRIBUTE}="block"]`,
    PARAGRAPH_SELECTOR,
    `[${DIFF_UNIT_ATTRIBUTE}]`,
  ]) {
    const block = mark.closest(selector);
    if (block && block !== container && container.contains(block)) return block;
  }
  return mark;
}

const REMOVED_BLOCK = `[${DIFF_REMOVED_ATTRIBUTE}="block"]`;

/**
 * One stop of the diff's step buttons: the blocks a step shows together, in
 * reading order. It is one block that holds changes, or a run of removed
 * blocks together with the added block right after them, which replaces them.
 */
export type ChangedParagraph = readonly Element[];

/** Whether `next` follows a run of removed blocks that ends in `last`, as part of that run or as its replacement. */
function continuesRemovedRun(last: Element, next: Element): boolean {
  return (
    last.matches(REMOVED_BLOCK) &&
    last.nextElementSibling === next &&
    (next.matches(REMOVED_BLOCK) || next.hasAttribute(DIFF_ADDED_ATTRIBUTE))
  );
}

/**
 * The changed paragraphs of the diff marked in `container`, in reading
 * order. A change that runs across several blocks puts each of them in its
 * own changed paragraph, unless they form a removed run with its
 * replacement. The page marks each change's elements with
 * `DIFF_CHANGE_ATTRIBUTE`, and the function reads only those marks.
 */
export function changedParagraphs(container: HTMLElement): ChangedParagraph[] {
  const blocks = new Set<Element>();
  for (const mark of container.querySelectorAll(`[${DIFF_CHANGE_ATTRIBUTE}]`)) {
    blocks.add(paragraphOf(container, mark));
  }
  const paragraphs: Element[][] = [];
  for (const block of blocks) {
    const current = paragraphs.at(-1);
    const last = current?.at(-1);
    if (current && last && continuesRemovedRun(last, block)) current.push(block);
    else paragraphs.push([block]);
  }
  return paragraphs;
}

/**
 * The space a step leaves above a changed paragraph: one line of its first
 * block, so the reader sees the line before the change too.
 */
export function paragraphMargin(paragraph: ChangedParagraph): number {
  const first = paragraph[0];
  if (!first) return 0;
  const style = window.getComputedStyle(first);
  const lineHeight = parseFloat(style.lineHeight);
  if (Number.isFinite(lineHeight)) return lineHeight;
  // A line height of `normal` is about 1.2 times the font size.
  return (parseFloat(style.fontSize) || 16) * 1.2;
}

/** How far a changed paragraph's top sits from the window's top, in pixels. */
function paragraphTop(paragraph: ChangedParagraph): number {
  return Math.min(...paragraph.map((block) => block.getBoundingClientRect().top));
}

/** Where a changed paragraph sits in the window, as a step reads it. */
export interface ParagraphPlace {
  /** The paragraph's top, in pixels from the window's top. */
  top: number;
  /** The space a step leaves above the paragraph, as `paragraphMargin` gives it. */
  margin: number;
}

/** Where each changed paragraph sits in the window, in the same order. */
export function paragraphPlaces(paragraphs: readonly ChangedParagraph[]): ParagraphPlace[] {
  return paragraphs.map((p) => ({ top: paragraphTop(p), margin: paragraphMargin(p) }));
}

/**
 * Scroll the window so the changed paragraph sits one line below the sticky
 * bars, which are `barsHeight` pixels tall. A paragraph that fits in the view
 * then shows whole.
 */
export function scrollToParagraph(
  paragraph: ChangedParagraph,
  barsHeight: number,
  behavior: ScrollBehavior,
): void {
  const top = paragraphTop(paragraph) - barsHeight - paragraphMargin(paragraph);
  window.scrollBy?.({ top, behavior });
}

/** Where the reader is when they step to the previous or next changed paragraph. */
export interface StepStart {
  /** Where each changed paragraph sits, in reading order, as `paragraphPlaces` gives it. */
  places: readonly ParagraphPlace[];
  /** The bottom of the sticky bars, which is the top of the reader's view. */
  line: number;
  /** The bottom of the reader's view, which is the window's height. */
  bottom: number;
  /** The number of the changed paragraph the last step went to, if any. */
  last?: number;
}

/**
 * The changed paragraph one step from where the reader is, down for
 * `direction` 1 and up for -1, by its number in `places`. A step wraps around
 * at either end. `places` must hold at least one paragraph. Every step that
 * the window can scroll moves the page by at least a line.
 *
 * - While the top of the last step's paragraph is still in view, the step
 *   goes to the paragraph next to it by number. A paragraph that the page
 *   can't scroll to the top of the view then still takes a step.
 * - Otherwise the step goes down to the first paragraph more than a line
 *   below where a step would put it, or up to the last paragraph whose top
 *   the sticky bars hide.
 */
export function stepParagraph(start: StepStart, direction: 1 | -1): number {
  const { places, line, bottom, last } = start;
  const count = places.length;
  const lastTop = last === undefined ? undefined : places[last]?.top;
  // The bars may cover a pixel of a paragraph that a step put below them.
  if (last !== undefined && lastTop !== undefined && lastTop >= line - 1 && lastTop < bottom) {
    return (last + direction + count) % count;
  }
  if (direction === 1) {
    const below = places.findIndex(({ top, margin }) => top > line + 2 * margin);
    return below < 0 ? 0 : below;
  }
  const above = places.findLastIndex(({ top }) => top < line - 1);
  return above < 0 ? count - 1 : above;
}
