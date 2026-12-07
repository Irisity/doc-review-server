import type { DeletedText, RevisionDiff } from '@doc-review/core';
import { collectVisibleTextNodes, DIFF_REMOVED_ATTRIBUTE } from './visible-text';

/** A diff ready for the page: the marks, and the HTML of each run of removed blocks. */
export interface PageDiff {
  diff: RevisionDiff;
  /** The newer revision's number of top-level blocks, which the page checks before it marks blocks. */
  unitCount: number;
  /** The sanitized HTML of each of `diff.removedUnits`, in the same order. */
  removedHtml: string[];
}

/** The attribute that numbers the change a mark belongs to, counted from 0. */
export const DIFF_CHANGE_ATTRIBUTE = 'data-diff-change';

/**
 * The attribute on a block the newer revision added. The marks carry
 * attributes, not classes, because both sanitizers strip `data-diff-*` from a
 * document, so a document can't dress its own text up as a change. Removed
 * text carries `DIFF_REMOVED_ATTRIBUTE`, set to `line` for text shown on its
 * own line and `block` for removed blocks.
 */
export const DIFF_ADDED_ATTRIBUTE = 'data-diff-added';

interface Positioned {
  node: Text;
  start: number;
}

function positions(container: HTMLElement): Positioned[] {
  let start = 0;
  return collectVisibleTextNodes(container).map((node) => {
    const entry = { node, start };
    start += node.data.length;
    return entry;
  });
}

/** The index of the last node that starts before `offset`, or -1. */
function lastStartingBefore(nodes: readonly Positioned[], offset: number): number {
  let low = 0;
  let high = nodes.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (nodes[middle].start < offset) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

function markChange(element: Element, change: number): void {
  element.setAttribute(DIFF_CHANGE_ATTRIBUTE, String(change));
}

/**
 * Where a removed text goes, as a node to insert before or a node to append
 * after. At the border between two text nodes, it stays with the text that
 * isn't a line break, so words removed at the end of a paragraph stay inside
 * that paragraph.
 */
function insertionPoint(nodes: readonly Positioned[], at: number): { before?: Node; after?: Text } {
  const i = lastStartingBefore(nodes, at);
  const previous = nodes[i];
  const next = nodes[i + 1];
  if (previous && at < previous.start + previous.node.data.length) {
    return { before: previous.node.splitText(at - previous.start) };
  }
  if (!next) return previous ? { after: previous.node } : {};
  if (previous && /^\n/.test(next.node.data) && !/\n$/.test(previous.node.data)) {
    return { after: previous.node };
  }
  return { before: next.node };
}

function removedText(mark: DeletedText): HTMLElement {
  const del = document.createElement('del');
  del.setAttribute(DIFF_REMOVED_ATTRIBUTE, mark.block ? 'line' : '');
  markChange(del, mark.change);
  del.textContent = mark.text;
  return del;
}

/**
 * Mark the words and lines a diff found in `container`, which holds the
 * newer revision's HTML, freshly set and with no diagram drawn yet. Removed
 * text goes in struck through, and added text gets an `ins` around it.
 *
 * The page's text must equal the diff's text, or the offsets would land on
 * the wrong words. When it doesn't, the function marks nothing and returns
 * false.
 */
export function paintDiffText(container: HTMLElement, page: PageDiff): boolean {
  const { diff } = page;
  if (
    collectVisibleTextNodes(container)
      .map((n) => n.data)
      .join('') !== diff.text
  )
    return false;

  // Removed text first, from the end, so each split leaves the earlier nodes
  // where they were. The page skips removed text when it counts offsets.
  let nodes = positions(container);
  const deleted = [...diff.deleted].sort((a, b) => b.at - a.at);
  for (const mark of deleted) {
    const point = insertionPoint(nodes, mark.at);
    const del = removedText(mark);
    if (point.before) point.before.parentNode?.insertBefore(del, point.before);
    else if (point.after) point.after.after(del);
  }

  nodes = positions(container);
  const inserted = [...diff.inserted].sort((a, b) => b.start - a.start);
  for (const mark of inserted) {
    for (let i = lastStartingBefore(nodes, mark.end); i >= 0; i--) {
      const { node, start } = nodes[i];
      const end = start + node.data.length;
      if (end <= mark.start) break;
      const from = Math.max(mark.start, start) - start;
      const to = Math.min(mark.end, end) - start;
      if (node.data.slice(from, to).trim() === '') continue;
      let target = node;
      if (to < target.data.length) target.splitText(to);
      if (from > 0) target = target.splitText(from);
      const ins = document.createElement('ins');
      markChange(ins, mark.change);
      target.replaceWith(ins);
      ins.append(target);
    }
  }
  return true;
}

/**
 * Mark the blocks a diff found added, and put in the blocks it found removed.
 * `container` holds the newer revision with its diagrams drawn, so each
 * top-level element stands for one top-level block of the revision. When
 * the counts disagree, the function marks no block and returns false.
 */
export function paintDiffBlocks(container: HTMLElement, page: PageDiff): boolean {
  const blocks = Array.from(container.children);
  if (blocks.length !== page.unitCount) return false;
  for (const { unit, change } of page.diff.addedUnits) {
    blocks[unit].setAttribute(DIFF_ADDED_ATTRIBUTE, '');
    markChange(blocks[unit], change);
  }
  page.diff.removedUnits.forEach((mark, index) => {
    const block = document.createElement('div');
    block.setAttribute(DIFF_REMOVED_ATTRIBUTE, 'block');
    markChange(block, mark.change);
    block.innerHTML = page.removedHtml[index] ?? '';
    // Positions in the older revision mean nothing on this page.
    for (const el of block.querySelectorAll('[data-src-start], [data-src-end]')) {
      el.removeAttribute('data-src-start');
      el.removeAttribute('data-src-end');
    }
    const before = blocks[mark.before];
    if (before) container.insertBefore(block, before);
    else container.append(block);
  });
  return true;
}
