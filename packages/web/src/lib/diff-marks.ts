import {
  DIFF_UNIT_ATTRIBUTE,
  type DeletedText,
  type RemovedPlacement,
  type RemovedUnits,
  type RevisionDiff,
} from '@doc-review/core';
import { collectVisibleTextNodes, DIFF_REMOVED_ATTRIBUTE } from './visible-text';

/** A diff ready for the page: the marks, and the HTML of each run of removed blocks. */
export interface PageDiff {
  diff: RevisionDiff;
  /** The newer revision's number of units, which the page checks before it marks blocks. */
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
 * that paragraph. Words that the diff says ended their unit stay with the
 * node that ends at the border, even when the next unit's text starts there.
 */
function insertionPoint(
  nodes: readonly Positioned[],
  mark: DeletedText,
): { before?: Node; after?: Text } {
  const at = mark.at;
  const i = lastStartingBefore(nodes, at);
  const previous = nodes[i];
  const next = nodes[i + 1];
  if (previous && at < previous.start + previous.node.data.length) {
    return { before: previous.node.splitText(at - previous.start) };
  }
  if (previous && mark.atUnitEnd && at === previous.start + previous.node.data.length) {
    return { after: previous.node };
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
    const point = insertionPoint(nodes, mark);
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
 * The elements that stand for the revision's units. An HTML document marks
 * each with `data-diff-unit`. In a markdown document, each top-level element
 * stands for one top-level block.
 */
function unitElements(container: HTMLElement): Element[] {
  const marked = container.querySelectorAll(`[${DIFF_UNIT_ATTRIBUTE}]`);
  return marked.length > 0 ? Array.from(marked) : Array.from(container.children);
}

/** Where a run of removed units goes: beside `element`, after climbing `climb` parents. */
interface RemovedTarget {
  element: Element;
  side: RemovedPlacement['side'];
  climb: number;
}

/** Matches `url(#id)`, with or without quotes, and gives the id. */
const ID_REFERENCE = /url\(\s*(['"]?)#([^'")\s]+)\1\s*\)/g;

/**
 * Give the ids inside the svg elements of a removed run a name of their own,
 * and point the run's references at the new names, so the removed drawing
 * keeps its own markers, gradients and shapes. Every other id goes, so the
 * page holds no duplicate. `run` numbers the removed run among the page's.
 */
function renameRemovedIds(elements: readonly Element[], run: number): void {
  const renamed = new Map<string, string>();
  for (const el of elements) {
    const id = el.getAttribute('id');
    if (id === null) continue;
    if (el.closest('svg')) {
      const name = `diff-removed-${run}-${id}`;
      renamed.set(id, name);
      el.setAttribute('id', name);
    } else {
      el.removeAttribute('id');
    }
  }
  if (renamed.size === 0) return;
  const rename = (id: string) => renamed.get(id) ?? id;
  for (const el of elements) {
    for (const attribute of Array.from(el.attributes)) {
      if (attribute.name === 'id') continue;
      if (/^(xlink:)?href$/.test(attribute.name) && attribute.value.startsWith('#')) {
        attribute.value = `#${rename(attribute.value.slice(1))}`;
      } else if (attribute.value.includes('url(')) {
        attribute.value = attribute.value.replace(
          ID_REFERENCE,
          (_, quote: string, id: string) => `url(${quote}#${rename(id)}${quote})`,
        );
      }
    }
  }
}

/**
 * Put the removed units of an HTML document in beside `target`, before it or
 * after it. Each element of the run carries the removed mark itself, so a
 * table row stays a row of its table. `run` numbers the run, which keeps the
 * ids inside a removed svg apart from the ids of other runs.
 *
 * `lastAfter` holds, for each element that runs go after, the last node a run
 * put there, so the runs that go after one element keep their order.
 */
function insertRemovedUnits(
  html: string,
  change: number,
  run: number,
  target: RemovedTarget | undefined,
  lastAfter: Map<Element, ChildNode>,
): void {
  const template = document.createElement('template');
  template.innerHTML = html;
  const nodes: ChildNode[] = [];
  for (const node of Array.from(template.content.childNodes)) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const element = node as Element;
      element.setAttribute(DIFF_REMOVED_ATTRIBUTE, 'block');
      markChange(element, change);
      nodes.push(element);
    } else if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) {
      const span = document.createElement('span');
      span.setAttribute(DIFF_REMOVED_ATTRIBUTE, 'block');
      markChange(span, change);
      span.append(node);
      nodes.push(span);
    }
  }
  const elements = nodes.flatMap((node) => [
    node as Element,
    ...(node as Element).querySelectorAll('*'),
  ]);
  for (const el of elements) {
    el.removeAttribute('data-src-start');
    el.removeAttribute('data-src-end');
    el.removeAttribute(DIFF_UNIT_ATTRIBUTE);
  }
  renameRemovedIds(elements, run);
  if (!target || nodes.length === 0) return;
  let anchor = target.element;
  for (let level = 0; level < target.climb && anchor.parentElement; level++) {
    anchor = anchor.parentElement;
  }
  if (target.side === 'before') {
    anchor.before(...nodes);
    return;
  }
  (lastAfter.get(anchor) ?? anchor).after(...nodes);
  lastAfter.set(anchor, nodes[nodes.length - 1]);
}

/**
 * Where a removed run goes among `blocks`, the page's unit elements. A run
 * with a placement goes where core put it. Any other run goes before the unit
 * it precedes, or after the last unit.
 */
function removedTarget(mark: RemovedUnits, blocks: readonly Element[]): RemovedTarget | undefined {
  const { placement } = mark;
  if (placement) {
    const element = blocks[placement.unit];
    return element && { element, side: placement.side, climb: placement.climb };
  }
  const before = blocks[mark.before];
  if (before) return { element: before, side: 'before', climb: 0 };
  const last = blocks.at(-1);
  return last && { element: last, side: 'after', climb: 0 };
}

/**
 * Mark the blocks a diff found added, and put in the blocks it found removed.
 * `container` holds the newer revision with its diagrams drawn. When the
 * number of unit elements disagrees with the diff, the function marks no
 * block and returns false.
 */
export function paintDiffBlocks(container: HTMLElement, page: PageDiff): boolean {
  const marked = container.querySelector(`[${DIFF_UNIT_ATTRIBUTE}]`) !== null;
  const blocks = unitElements(container);
  if (blocks.length !== page.unitCount) return false;
  for (const { unit, change } of page.diff.addedUnits) {
    blocks[unit].setAttribute(DIFF_ADDED_ATTRIBUTE, '');
    markChange(blocks[unit], change);
  }
  const lastAfter = new Map<Element, ChildNode>();
  page.diff.removedUnits.forEach((mark, index) => {
    if (marked) {
      const target = removedTarget(mark, blocks);
      insertRemovedUnits(page.removedHtml[index] ?? '', mark.change, index, target, lastAfter);
      return;
    }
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
