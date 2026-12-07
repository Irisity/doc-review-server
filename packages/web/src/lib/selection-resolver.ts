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

import { CONTEXT_LENGTH } from '@doc-review/core';
import { diagramOf, labelOf, type DiagramElement } from './diagrams';
import {
  collectVisibleTextNodes,
  DIFF_REMOVED_ATTRIBUTE,
  getVisibleTextContent,
  getVisibleTextOffset,
} from './visible-text';

/** A selection in the document, as a new comment anchors to it. */
export interface SelectionInfo {
  /** The selected text, or a diagram's whole label, trimmed. */
  text: string;
  /** Up to `CONTEXT_LENGTH` characters before the text. */
  contextBefore: string;
  /** Up to `CONTEXT_LENGTH` characters after the text. */
  contextAfter: string;
  /** Where the text starts in the container's visible text. */
  offset: number;
  /**
   * For a selection inside a Mermaid diagram, which diagram. Its context then
   * comes from the diagram's own text.
   */
  diagramIndex?: number;
}

/**
 * The part of `range` that lies inside `containerEl`, or null if none of it
 * does.
 *
 * A drag that ends in the sheet's empty area below the text does not stop at
 * the last character: the browser carries the range's end into whatever layout
 * element the pointer was over, so its `commonAncestorContainer` is a wrapper
 * ABOVE the prose. Testing containment on that ancestor threw the entire
 * selection away. Clamping keeps what the reader actually selected inside the
 * document and drops the overshoot.
 */
function clampToContainer(range: Range, containerEl: HTMLElement): Range | null {
  const bounds = containerEl.ownerDocument.createRange();
  bounds.selectNodeContents(containerEl);

  const clamped = range.cloneRange();
  const startsBefore = clamped.compareBoundaryPoints(Range.START_TO_START, bounds) < 0;
  const endsAfter = clamped.compareBoundaryPoints(Range.END_TO_END, bounds) > 0;
  // Clamp onto real text rather than onto the container's own boundary points.
  // getVisibleTextOffset walks text nodes and returns the container's total
  // length when it never meets the node it was handed, so a boundary resolving
  // to a childless first block (a leading rule or image) reported the END of
  // the document as this selection's offset, and anchor disambiguation then had
  // the wrong hint entirely.
  const texts = startsBefore || endsAfter ? collectVisibleTextNodes(containerEl) : [];
  if (startsBefore) {
    const first = texts[0];
    if (first) clamped.setStart(first, 0);
    else clamped.setStart(bounds.startContainer, bounds.startOffset);
  }
  if (endsAfter) {
    const last = texts[texts.length - 1];
    if (last) clamped.setEnd(last, last.textContent?.length ?? 0);
    else clamped.setEnd(bounds.endContainer, bounds.endOffset);
  }
  // A selection entirely outside the container clamps to nothing, which is the
  // case the old containment check was right about.
  return clamped.collapsed ? null : clamped;
}

export function resolveSelection(containerEl: HTMLElement): SelectionInfo | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;

  const range = clampToContainer(sel.getRangeAt(0), containerEl);
  if (!range) return null;
  // Text a diff shows from an older revision isn't in the revision in view,
  // so no comment can anchor to it.
  if (touchesRemovedText(range, containerEl)) return null;

  // `Selection.toString()` reports block boundaries, so two paragraphs come
  // back separated by a blank line; `Range.toString()` runs them together.
  //
  // Prefer the selection's own string whenever the clamp only dropped empty
  // layout space, which is the whitespace-release case it exists for. When the
  // clamp removed actual content, the drag ran into another surface and the
  // clamped text is the honest answer.
  // Compared without whitespace, since the whole difference between the two is
  // whitespace: same characters means the clamp dropped nothing that matters.
  const squash = (t: string) => t.replace(/\s+/g, '');
  const selectionText = sel.toString();
  const clampedText = range.toString();
  const rawText = squash(selectionText) === squash(clampedText) ? selectionText : clampedText;
  const text = rawText.trim();
  if (!text) return null;

  // Adjust for leading whitespace that trim() removed so context windows
  // align with the trimmed anchor text, not the raw selection boundaries.
  const leadingTrim = rawText.length - rawText.trimStart().length;

  const diagram = diagramOf(range.commonAncestorContainer, containerEl);
  if (diagram) return resolveDiagramSelection(containerEl, diagram, range, text, leadingTrim);

  if (text.length < 2) return null;

  // Get surrounding context from the rendered text
  const fullText = getVisibleTextContent(containerEl);
  const selStart = getVisibleTextOffset(containerEl, range.startContainer, range.startOffset);

  const adjustedStart = selStart + leadingTrim;
  const selEnd = adjustedStart + text.length;

  const contextBefore = fullText.slice(Math.max(0, adjustedStart - CONTEXT_LENGTH), adjustedStart);
  const contextAfter = fullText.slice(selEnd, selEnd + CONTEXT_LENGTH);

  return {
    text,
    contextBefore,
    contextAfter,
    offset: adjustedStart,
  };
}

/** Whether `range` starts, ends or passes through text that a diff shows as removed. */
function touchesRemovedText(range: Range, containerEl: HTMLElement): boolean {
  const selector = `[${DIFF_REMOVED_ATTRIBUTE}]`;
  const inRemoved = (node: Node) =>
    (node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement)?.closest(
      selector,
    ) != null;
  if (inRemoved(range.startContainer) || inRemoved(range.endContainer)) return true;
  return Array.from(containerEl.querySelectorAll(selector)).some((el) => range.intersectsNode(el));
}

/**
 * A selection inside a diagram anchors to the label that holds it, so its
 * text is the whole label. A selection across several labels keeps the text
 * as selected. The context comes from the diagram's own text, where the page
 * later looks for the label again.
 */
function resolveDiagramSelection(
  containerEl: HTMLElement,
  diagram: DiagramElement,
  range: Range,
  selected: string,
  leadingTrim: number,
): SelectionInfo | null {
  const root = diagram.element;
  const label = labelOf(range.commonAncestorContainer, root);
  let text = selected;
  let start: number;
  const labelText = label ? getVisibleTextContent(label) : '';
  if (label && labelText.trim()) {
    text = labelText.trim();
    start = textStartOf(root, label) + (labelText.length - labelText.trimStart().length);
  } else {
    start = getVisibleTextOffset(root, range.startContainer, range.startOffset) + leadingTrim;
  }
  const diagramText = getVisibleTextContent(root);
  return {
    text,
    contextBefore: diagramText.slice(Math.max(0, start - CONTEXT_LENGTH), start),
    contextAfter: diagramText.slice(start + text.length, start + text.length + CONTEXT_LENGTH),
    offset: textStartOf(containerEl, root) + start,
    diagramIndex: diagram.index,
  };
}

/**
 * Where `element`'s visible text starts in `root`'s. A drawn diagram starts
 * with a `<style>` element whose text never shows, so this looks for the
 * first visible text node inside `element`.
 */
function textStartOf(root: Node, element: Element): number {
  let total = 0;
  for (const node of collectVisibleTextNodes(root)) {
    if (element.contains(node)) return total;
    total += node.data.length;
  }
  return total;
}
