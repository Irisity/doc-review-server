/*
 * Copied from md-redline (https://github.com/dejuknow/md-redline) at commit
 * 250bd6a. THIRD_PARTY_NOTICES.md lists the file and any changes made to it.
 *
 * MIT License
 *
 * Copyright (c) 2026 Dennis Ju
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

import { findQuote, type TextRange } from '@doc-review/core';
import { collectVisibleTextNodes } from './visible-text';

/** Find an occurrence of `text` in the container's text nodes and wrap it in <mark> elements.
 *  `findQuote` finds the occurrence: `contextBefore` and `contextAfter` choose
 *  between repeats first, and `hintOffset`, in the container's visible text,
 *  breaks ties. A match that overlaps a range in `exclude` doesn't count.
 *  `exactHint` marks a hint measured over these same text nodes, so a match
 *  starting exactly there is taken before any other disambiguation.
 *  Handles text that spans multiple DOM elements.
 *  Returns whether it actually painted something: true if it wrapped at least
 *  one <mark> or handed a match to `onSvgText`, false on every early "no
 *  match" return. Callers use this to tell a real miss (the text is not in
 *  the render at all) apart from paint timing, which nothing here guesses at.
 *
 *  `textIndex`, from createWrapTextIndex, lets a run of calls on one container
 *  (the comment highlight pass) share the walk of the whole document: see
 *  WrapTextIndex. Every call paints exactly what it would without it. */
export function wrapText(
  container: HTMLElement,
  text: string,
  configure: (mark: HTMLElement) => void,
  hintOffset?: number,
  contextBefore?: string,
  contextAfter?: string,
  onSvgText?: (textEl: SVGElement, matchStart: number, matchEnd: number) => void,
  exactHint = false,
  textIndex?: WrapTextIndex,
  exclude?: readonly TextRange[],
): boolean {
  const index = textIndex && textIndex.container === container ? textIndex : undefined;
  const indexed = index?.segments != null;

  // Collect ALL text nodes — include those inside marks to support overlapping highlights.
  // With an index, the whole text is already known, and only the blocks the
  // match spans are walked, once the match is found.
  let allNodeInfo: TextNodeInfo[] = [];
  let fullText: string;
  if (indexed) {
    if (index!.segments!.length === 0) return false;
    fullText = index!.fullText;
  } else {
    const allTextNodes = collectVisibleTextNodes(container);
    if (allTextNodes.length === 0) return false;

    // Build concatenated text with position tracking (all nodes, for offset-based matching)
    let allPos = 0;
    for (const tn of allTextNodes) {
      const len = tn.textContent?.length || 0;
      allNodeInfo.push({ node: tn, globalStart: allPos, length: len });
      allPos += len;
    }
    fullText = allTextNodes.map((n) => n.textContent || '').join('');
  }

  // Find the match. An exact hint that lands on the text is taken as is: table
  // cells run together in this text, so a selection of a bold "source"
  // opening a row could otherwise paint the "knowledge source" ending the row
  // above.
  const matchRange =
    exactHint && hintOffset !== undefined && fullText.startsWith(text, hintOffset)
      ? { start: hintOffset, end: hintOffset + text.length }
      : findQuote(fullText, text, {
          prefix: contextBefore,
          suffix: contextAfter,
          hint: hintOffset,
          exclude,
        });
  if (!matchRange) return false;
  const matchStart = matchRange.start;
  const matchEnd = matchRange.end;
  const touched = indexed ? segmentsInRange(index!.segments!, matchStart, matchEnd) : [];
  if (indexed) allNodeInfo = textNodesOfSegments(touched);

  // Determine which text nodes the match spans and their local offsets
  const wraps: { node: Text; start: number; end: number }[] = [];
  for (const info of allNodeInfo) {
    const nodeEnd = info.globalStart + info.length;
    if (nodeEnd <= matchStart || info.globalStart >= matchEnd) continue;
    const localStart = Math.max(0, matchStart - info.globalStart);
    const localEnd = Math.min(info.length, matchEnd - info.globalStart);
    if (localStart < localEnd) {
      wraps.push({ node: info.node, start: localStart, end: localEnd });
    }
  }
  if (wraps.length === 0) return false;

  // Filter out whitespace-only portions
  const nonEmptyWraps = wraps.filter(({ node: tn, start, end }) => {
    const slice = tn.textContent?.slice(start, end) || '';
    return slice.trim().length > 0;
  });

  // SVG <text>/<tspan> cannot render HTML children; wrapping a text portion
  // in an HTML <mark> there produces a zero-size mark and the wrapped text
  // disappears. Redirect those wraps to a callback that styles the parent
  // <text> element directly; other wraps proceed as HTML marks.
  // (foreignObject contents are HTML and wrap normally.)
  const visibleWraps: typeof nonEmptyWraps = [];
  // Key: SVG <text> element, value: min/max char offsets within its textContent.
  // Multi-wrap groups (e.g. tspan-split text) get unioned into a single range.
  const svgTextRanges = new Map<SVGElement, { start: number; end: number }>();
  for (const w of nonEmptyWraps) {
    const svgTextParent = findSvgTextAncestor(w.node);
    if (svgTextParent) {
      // Compute char offset of this wrap within the <text> element's own textContent.
      const offset = textNodeOffsetWithin(svgTextParent, w.node);
      if (offset < 0) continue;
      const matchStart = offset + w.start;
      const matchEnd = offset + w.end;
      const existing = svgTextRanges.get(svgTextParent);
      if (existing) {
        existing.start = Math.min(existing.start, matchStart);
        existing.end = Math.max(existing.end, matchEnd);
      } else {
        svgTextRanges.set(svgTextParent, { start: matchStart, end: matchEnd });
      }
    } else {
      visibleWraps.push(w);
    }
  }
  if (onSvgText) {
    for (const [el, range] of svgTextRanges) onSvgText(el, range.start, range.end);
  }
  // A match entirely inside SVG <text> content has nothing left to wrap in an
  // HTML <mark>, but it was still found and handed off, so it counts as painted.
  if (visibleWraps.length === 0) {
    // The SVG styling may have touched the blocks; nothing is tidied here.
    if (indexed) settleIndexAfterWrap(index!, touched, false);
    return svgTextRanges.size > 0;
  }

  // Group wraps by block parent so we merge wraps within the same block
  // (e.g. text nodes split by <strong>) into a single <mark>, while creating
  // separate marks for wraps in different blocks (e.g. different <li>s).
  const groups: { node: Text; start: number; end: number }[][] = [];
  let currentGroup: (typeof groups)[0] = [];
  let currentBlock: Element | null = null;

  for (const w of visibleWraps) {
    const block = getBlockParent(w.node);
    if (block !== currentBlock && currentGroup.length > 0) {
      groups.push(currentGroup);
      currentGroup = [];
    }
    currentBlock = block;
    currentGroup.push(w);
  }
  if (currentGroup.length > 0) groups.push(currentGroup);

  // Process each group in reverse to avoid invalidating earlier positions
  for (let g = groups.length - 1; g >= 0; g--) {
    const group = groups[g];
    if (group.length > 1) {
      // Multiple wraps in the same block — use Range to wrap them in a single
      // <mark>.  extractContents() splits partially-selected inline elements
      // (e.g. <strong>), preserving formatting while producing one mark (no seam).
      const mark = document.createElement('mark');
      configure(mark);

      const firstWrap = group[0];
      const lastWrap = group[group.length - 1];
      const range = document.createRange();
      range.setStart(firstWrap.node, firstWrap.start);
      range.setEnd(lastWrap.node, lastWrap.end);

      // extractContents() would split a chip the range only partly covers
      // into two chips, each with its own padding, and the line reflows.
      // Pull such an end of the range out to the chip's edge: a chip covered
      // from its first (or to its last) character moves into the mark whole,
      // and a chip covered partway gets its own mark inside it instead.
      const innerRanges: Range[] = [];
      const startChip = findChipAncestor(firstWrap.node);
      if (startChip && !startChip.contains(lastWrap.node)) {
        const inner = document.createRange();
        inner.setStart(firstWrap.node, firstWrap.start);
        inner.setEnd(startChip, startChip.childNodes.length);
        const before = document.createRange();
        before.setStart(startChip, 0);
        before.setEnd(firstWrap.node, firstWrap.start);
        if (before.toString() === '') {
          range.setStartBefore(startChip);
        } else {
          innerRanges.push(inner);
          range.setStartAfter(startChip);
        }
      }
      const endChip = findChipAncestor(lastWrap.node);
      if (endChip && !endChip.contains(firstWrap.node)) {
        const inner = document.createRange();
        inner.setStart(endChip, 0);
        inner.setEnd(lastWrap.node, lastWrap.end);
        const after = document.createRange();
        after.setStart(lastWrap.node, lastWrap.end);
        after.setEnd(endChip, endChip.childNodes.length);
        if (after.toString() === '') {
          range.setEndAfter(endChip);
        } else {
          innerRanges.push(inner);
          range.setEndBefore(endChip);
        }
      }

      for (const inner of innerRanges) {
        const innerMark = document.createElement('mark');
        configure(innerMark);
        try {
          const fragment = inner.extractContents();
          innerMark.appendChild(fragment);
          inner.insertNode(innerMark);
        } catch {
          // Skip if extraction fails
        }
      }

      if (!range.collapsed) {
        try {
          const fragment = range.extractContents();
          mark.appendChild(fragment);
          range.insertNode(mark);
        } catch {
          // Skip if extraction fails
        }
      }
    } else {
      // Single wrap in this block — use surroundContents
      const { node: tn, start, end } = group[0];
      const range = document.createRange();
      range.setStart(tn, start);
      range.setEnd(tn, end);
      const mark = document.createElement('mark');
      configure(mark);
      try {
        range.surroundContents(mark);
      } catch {
        try {
          const fragment = range.extractContents();
          mark.appendChild(fragment);
          range.insertNode(mark);
        } catch {
          // Skip if all wrapping fails
        }
      }
    }
  }

  if (indexed) {
    settleIndexAfterWrap(index!, touched);
  } else {
    pruneEmptyInlineFormatting(container);
    if (index) buildWrapTextIndex(index);
  }
  return true;
}

type TextNodeInfo = { node: Text; globalStart: number; length: number };

interface WrapTextSegment {
  /** A direct child of the container. */
  node: ChildNode;
  /** Its visible text's span in the container's visible text. */
  start: number;
  end: number;
}

/**
 * The comment highlight pass calls wrapText once per comment group, and each
 * call used to walk every text node in the document to find its anchor: on a
 * long document with many comments that walk was most of the time it took to
 * show the document. Wrapping never changes the visible text, only how it is
 * split into nodes, so the pass keeps the text and the span of each top-level
 * block. A call then matches against the kept text and walks only the blocks
 * its match spans, and tidies only those.
 *
 * The index is built after the first wrap, which tidies the whole container
 * (empty inline elements go); after that, only the blocks a wrap touched can
 * change. When a wrap changes the container's own children (a mark at the top
 * level) or a block's text length (tidying dropped whitespace), the index is
 * dropped and the next call walks everything again and rebuilds it.
 */
export interface WrapTextIndex {
  container: HTMLElement;
  fullText: string;
  /** Null until built, and again whenever a wrap invalidates it. */
  segments: WrapTextSegment[] | null;
  childCount: number;
}

export function createWrapTextIndex(container: HTMLElement): WrapTextIndex {
  return { container, fullText: '', segments: null, childCount: 0 };
}

function visibleTextOf(node: ChildNode): string {
  if (node.nodeType === Node.TEXT_NODE) return (node as Text).data;
  if (node.nodeType !== Node.ELEMENT_NODE) return '';
  let text = '';
  for (const tn of collectVisibleTextNodes(node)) text += tn.data;
  return text;
}

function buildWrapTextIndex(index: WrapTextIndex) {
  const segments: WrapTextSegment[] = [];
  let fullText = '';
  for (const node of index.container.childNodes) {
    const text = visibleTextOf(node);
    segments.push({ node, start: fullText.length, end: fullText.length + text.length });
    fullText += text;
  }
  index.fullText = fullText;
  index.segments = segments;
  index.childCount = index.container.childNodes.length;
}

/** The segments whose text overlaps [start, end), in order. */
function segmentsInRange(
  segments: WrapTextSegment[],
  start: number,
  end: number,
): WrapTextSegment[] {
  // First segment ending after `start`.
  let lo = 0;
  let hi = segments.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid].end <= start) lo = mid + 1;
    else hi = mid;
  }
  const out: WrapTextSegment[] = [];
  for (let i = lo; i < segments.length && segments[i].start < end; i++) {
    if (segments[i].end > segments[i].start) out.push(segments[i]);
  }
  return out;
}

function textNodesOfSegments(segments: WrapTextSegment[]): TextNodeInfo[] {
  const out: TextNodeInfo[] = [];
  for (const seg of segments) {
    let pos = seg.start;
    const nodes =
      seg.node.nodeType === Node.TEXT_NODE ? [seg.node as Text] : collectVisibleTextNodes(seg.node);
    for (const node of nodes) {
      out.push({ node, globalStart: pos, length: node.data.length });
      pos += node.data.length;
    }
  }
  return out;
}

/**
 * After an indexed wrap: tidy the blocks it touched, as the full walk tidies
 * the whole container, and keep the index only if nothing it records moved.
 */
function settleIndexAfterWrap(index: WrapTextIndex, touched: WrapTextSegment[], tidy = true) {
  const { container } = index;
  let valid = container.childNodes.length === index.childCount;
  for (const seg of touched) {
    if (seg.node.parentNode !== container) {
      valid = false;
      continue;
    }
    // A wrap across top-level text can leave the container's child count as
    // it was (a mark goes in as an empty node between the runs moves into
    // it), so a text segment's own length is checked as well.
    if (seg.node.nodeType === Node.TEXT_NODE) {
      if ((seg.node as Text).data.length !== seg.end - seg.start) valid = false;
      continue;
    }
    if (seg.node.nodeType !== Node.ELEMENT_NODE) continue;
    const el = seg.node as HTMLElement;
    if (tidy) pruneEmptyInlineFormatting(el);
    if (tidy && isPrunableInline(el)) {
      el.remove();
      valid = false;
      continue;
    }
    if (visibleTextOf(el).length !== seg.end - seg.start) valid = false;
  }
  if (!valid) index.segments = null;
}

const BLOCK_TAGS = new Set([
  'P',
  'LI',
  'DIV',
  'BLOCKQUOTE',
  'TD',
  'TH',
  'DD',
  'DT',
  'PRE',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'SECTION',
  'ARTICLE',
]);

/** Inline elements drawn as a box (padding, fill, radius). Splitting one in two
 *  draws two boxes, so a highlight must never cut through one. */
const CHIP_TAGS = new Set(['CODE', 'KBD']);

/** The outermost chip element holding `node`, stopping at its block. The code
 *  inside a fenced block is not a chip: it has no box of its own. */
function findChipAncestor(node: Node): Element | null {
  let chip: Element | null = null;
  for (let el = node.parentElement; el && !BLOCK_TAGS.has(el.tagName); el = el.parentElement) {
    if (CHIP_TAGS.has(el.tagName) && el.parentElement?.tagName !== 'PRE') chip = el;
  }
  return chip;
}

function getBlockParent(node: Node): Element | null {
  let el = node.parentElement;
  while (el) {
    if (BLOCK_TAGS.has(el.tagName)) return el;
    el = el.parentElement;
  }
  return null;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Walk up from a text node; return the outermost SVG <text> ancestor, or null
 *  if not inside SVG text content (or if a <foreignObject> switches the context
 *  back to HTML before reaching an SVG text element). Used to redirect wraps
 *  away from SVG <text>/<tspan>/<textPath>, which cannot render HTML children. */
export function findSvgTextAncestor(node: Node): SVGElement | null {
  let el: Element | null = node.parentElement;
  let svgText: SVGElement | null = null;
  while (el) {
    if (el.namespaceURI === SVG_NS) {
      const tag = el.tagName.toLowerCase();
      if (tag === 'foreignobject') return svgText;
      if (tag === 'text') svgText = el as unknown as SVGElement;
      else if (tag === 'tspan' || tag === 'textpath') {
        if (!svgText) svgText = el as unknown as SVGElement;
      }
    }
    el = el.parentElement;
  }
  return svgText;
}

/** Depth-first char offset of a text node within an ancestor element's full
 *  textContent. Returns -1 if `target` is not a descendant of `ancestor`. */
function textNodeOffsetWithin(ancestor: Element, target: Text): number {
  const walker = document.createTreeWalker(ancestor, NodeFilter.SHOW_TEXT);
  let offset = 0;
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (node === target) return offset;
    offset += node.textContent?.length || 0;
  }
  return -1;
}

const EMPTY_INLINE_TAGS = new Set(['CODE', 'EM', 'STRONG', 'DEL', 'S', 'SUB', 'SUP', 'SPAN', 'A']);

/** An inline formatting element left with nothing to show, which a wrap can leave behind. */
function isPrunableInline(el: Element): boolean {
  if (!EMPTY_INLINE_TAGS.has(el.tagName)) return false;
  if (el.querySelector('img, svg, input, br, hr, iframe, video, audio, canvas')) return false;
  return (el.textContent || '').trim().length === 0;
}

function pruneEmptyInlineFormatting(container: HTMLElement) {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_ELEMENT);
  const toRemove: HTMLElement[] = [];
  let node: Node | null;

  while ((node = walker.nextNode())) {
    const el = node as HTMLElement;
    if (isPrunableInline(el)) toRemove.push(el);
  }

  for (const el of toRemove.reverse()) {
    el.remove();
  }
}
