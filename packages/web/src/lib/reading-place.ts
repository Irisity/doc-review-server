import { sourceChanges } from '@doc-review/core';
import { DIFF_REMOVED_ATTRIBUTE } from './visible-text';

/**
 * Where a reader is in one view of a document: the block at the top of the
 * window, below the page's sticky bars. Another view of the same document,
 * such as another revision or a diff, finds that block again.
 */
export interface ReadingPlace {
  /** The text of the revision the reader was reading. */
  source: string;
  /** Where the block starts in that text, as its `data-src-start` gives it. */
  offset: number;
  /**
   * How far the block's top sat below the sticky bars, in pixels. It is
   * negative when the bars cover the block's start.
   */
  inset: number;
}

/**
 * The height of the page's sticky bars, which `useStickyHeights` keeps in the
 * `--sticky-height` variable. The page's content scrolls beneath them.
 */
export function stickyBarsHeight(): number {
  const root = window.document.documentElement;
  return parseFloat(window.getComputedStyle(root).getPropertyValue('--sticky-height')) || 0;
}

/**
 * The reader's place in the article. It is the innermost block that the
 * sticky bars cut, or the first block below them. Blocks of removed text in a
 * diff come from another revision, so they never count.
 *
 * `source` must be the text of the revision the article shows, because the
 * blocks' `data-src-start` count its characters. The result is null when no
 * block reaches below the bars, such as in an empty article.
 */
export function readingPlace(
  container: HTMLElement,
  source: string,
  barsHeight: number,
): ReadingPlace | null {
  let place: Element | null = null;
  // Blocks come in document order, so a block's inner blocks follow it. The
  // walk goes into the first block that reaches below the bars, and stops at
  // the first block after it that it doesn't contain.
  for (const block of sourceBlocks(container)) {
    if (block.getBoundingClientRect().bottom <= barsHeight) continue;
    if (place && !place.contains(block)) break;
    place = block;
  }
  if (!place) return null;
  return {
    source,
    offset: Number(place.getAttribute('data-src-start')),
    inset: place.getBoundingClientRect().top - barsHeight,
  };
}

/**
 * Where a place's block starts in another revision's text. A block the other
 * revision kept moves by what changed above it. A block inside a change goes
 * to the start of the text that replaced it, or where the removed text was.
 */
export function placeOffset(place: ReadingPlace, source: string): number {
  let shift = 0;
  for (const change of sourceChanges(place.source, source)) {
    if (place.offset < change.oldStart) break;
    if (place.offset < change.oldEnd) return change.newStart;
    shift = change.newEnd - change.oldEnd;
  }
  return place.offset + shift;
}

/**
 * Scrolls the window so the place's block sits as far below the sticky bars
 * as it sat before. `source` must be the text of the revision the article
 * now shows. The block is the last one that starts at or before the place's
 * offset in that text, or the first block when none does. Returns false, and
 * scrolls nothing, when the article has no block.
 */
export function scrollToPlace(
  container: HTMLElement,
  source: string,
  place: ReadingPlace,
  barsHeight: number,
): boolean {
  const offset = mappedOffset(place, source);
  const blocks = sourceBlocks(container);
  let block = blocks[0];
  for (const candidate of blocks) {
    if (Number(candidate.getAttribute('data-src-start')) <= offset) block = candidate;
  }
  if (!block) return false;
  window.scrollBy?.({ top: block.getBoundingClientRect().top - barsHeight - place.inset });
  return true;
}

// The offset each place last mapped to, and the text it mapped into. The page
// scrolls to a place again after each repaint until the reader scrolls, and
// the line diff behind the offset costs too much to repeat for each.
const mapped = new WeakMap<ReadingPlace, { source: string; offset: number }>();

function mappedOffset(place: ReadingPlace, source: string): number {
  const known = mapped.get(place);
  if (known?.source === source) return known.offset;
  const offset = placeOffset(place, source);
  mapped.set(place, { source, offset });
  return offset;
}

/** The article's blocks that carry a position in the shown revision's text. */
function sourceBlocks(container: HTMLElement): Element[] {
  return Array.from(container.querySelectorAll('[data-src-start]')).filter(
    (block) => !block.closest(`[${DIFF_REMOVED_ATTRIBUTE}]`),
  );
}
