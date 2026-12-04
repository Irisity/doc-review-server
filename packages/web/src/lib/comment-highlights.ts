import type { TextRange } from '@doc-review/core';
import {
  applyMermaidHighlightStyles,
  applyMermaidSvgTextHighlight,
  getMermaidHighlightTheme,
  highlightWholeDiagram,
  setMermaidSvgTextHighlightActive,
  type MermaidHighlightTheme,
} from './mermaid-highlights';
import { collectVisibleTextNodes } from './visible-text';
import { createWrapTextIndex, wrapText } from './wrap-text';

/** A thread's quote on the revision in view, as the page highlights it. */
export interface Highlight {
  /** The thread's id, which the highlight carries in `data-comment-ids`. */
  id: string;
  quote: string;
  prefix: string;
  suffix: string;
  /**
   * Where the server found the quote in its own text. The server's text holds
   * each diagram's code where the page's holds its labels, so the offset only
   * breaks ties between repeats that the context can't tell apart.
   */
  hint?: number;
  /** For a comment on a diagram, which diagram, counted from 0 in source order. */
  diagramIndex?: number;
}

/** The selection a new comment is being written on. */
export interface SelectionHighlight {
  text: string;
  contextBefore: string;
  contextAfter: string;
  /** Where the selection starts in the page's visible text, measured on this same DOM. */
  offset: number;
  diagramIndex?: number;
}

/** The attribute on the selection's highlight, which the comment form lines up with. */
export const SELECTION_MARK_ATTRIBUTE = 'data-selection-mark';

/**
 * Highlight each thread's quote in `container`, which holds a freshly
 * rendered revision. Returns the ids of the threads whose quote the page
 * could not find.
 *
 * - A quote outside diagrams is found by its context, with its hint breaking
 *   ties, and never inside a diagram's labels.
 * - A quote on a diagram is looked for only in that diagram's labels. When
 *   the label isn't there, the whole diagram is highlighted.
 *
 * `diagrams` holds the element that stands for each diagram, by its index in
 * source order. The function must run on a container with no highlights yet,
 * because it adds to whatever marks it finds.
 */
export function paintHighlights(
  container: HTMLElement,
  highlights: readonly Highlight[],
  diagrams: readonly (HTMLElement | undefined)[],
  selection: SelectionHighlight | null,
): Set<string> {
  const theme = getMermaidHighlightTheme(getComputedStyle(document.documentElement));
  const unpainted = new Set<string>();
  const exclude = diagramRanges(container, diagrams);
  const index = createWrapTextIndex(container);

  const markFor = (id: string) => (mark: HTMLElement) => {
    mark.dataset.commentIds = id;
  };
  const svgLabelFor =
    (id: string) => (textEl: SVGElement, matchStart: number, matchEnd: number) => {
      const existing = textEl.dataset.commentIds ? textEl.dataset.commentIds.split(',') : [];
      if (!existing.includes(id)) existing.push(id);
      textEl.dataset.commentIds = existing.join(',');
      applyMermaidSvgTextHighlight(textEl, theme, false, matchStart, matchEnd, id);
    };

  // Text first, so every call shares the walk of the document. Painting
  // inside a diagram changes text nodes that the shared walk records.
  for (const highlight of highlights) {
    if (highlight.diagramIndex !== undefined) continue;
    const painted = wrapText(
      container,
      highlight.quote,
      markFor(highlight.id),
      highlight.hint,
      highlight.prefix,
      highlight.suffix,
      undefined,
      false,
      index,
      exclude,
    );
    if (!painted) unpainted.add(highlight.id);
  }

  for (const highlight of highlights) {
    if (highlight.diagramIndex === undefined) continue;
    const diagram = diagrams[highlight.diagramIndex];
    if (!diagram) {
      unpainted.add(highlight.id);
      continue;
    }
    const painted =
      diagram.querySelector('svg') !== null &&
      wrapText(
        diagram,
        highlight.quote,
        markFor(highlight.id),
        undefined,
        highlight.prefix,
        highlight.suffix,
        svgLabelFor(highlight.id),
      );
    if (!painted) highlightWholeDiagram(diagram, [highlight.id]);
  }

  // Chrome ignores a class's background on inline elements inside an SVG
  // foreignObject, which holds a diagram's HTML labels, so those marks get
  // inline styles.
  for (const diagram of diagrams) {
    for (const mark of diagram?.querySelectorAll<HTMLElement>('mark[data-comment-ids]') ?? []) {
      applyMermaidHighlightStyles(mark, theme, false);
    }
  }

  if (selection) paintSelection(container, selection, diagrams, exclude, theme);
  return unpainted;
}

/**
 * Show the highlights of thread `activeId` as active, and every other
 * highlight in `container` as not active, without a repaint. A diagram's
 * labels get their look from inline styles, so the function restyles those
 * too.
 */
export function showActiveThread(container: HTMLElement, activeId: string | null): void {
  const theme = getMermaidHighlightTheme(getComputedStyle(document.documentElement));
  for (const el of container.querySelectorAll<HTMLElement>('[data-comment-ids]')) {
    const ids = el.dataset.commentIds?.split(',') ?? [];
    const active = activeId !== null && ids.includes(activeId);
    el.toggleAttribute('data-active', active);
    if (el.tagName === 'MARK' && el.closest('.mermaid-block')) {
      applyMermaidHighlightStyles(el, theme, active);
    }
  }
  for (const rect of container.querySelectorAll<SVGElement>('rect[data-mdr-highlight-part]')) {
    const key = rect.getAttribute('data-mdr-highlight-for');
    const active = activeId !== null && (key?.endsWith(`-${activeId}`) ?? false);
    setMermaidSvgTextHighlightActive(rect, theme, active);
  }
}

/** Highlight the selection a new comment is being written on. */
function paintSelection(
  container: HTMLElement,
  selection: SelectionHighlight,
  diagrams: readonly (HTMLElement | undefined)[],
  exclude: readonly TextRange[],
  theme: MermaidHighlightTheme,
): void {
  const mark = (el: Element) => el.setAttribute(SELECTION_MARK_ATTRIBUTE, '');
  if (selection.diagramIndex === undefined) {
    wrapText(
      container,
      selection.text,
      mark,
      selection.offset,
      selection.contextBefore,
      selection.contextAfter,
      undefined,
      true,
      undefined,
      exclude,
    );
    return;
  }
  const diagram = diagrams[selection.diagramIndex];
  if (!diagram) return;
  const painted =
    diagram.querySelector('svg') !== null &&
    wrapText(
      diagram,
      selection.text,
      mark,
      undefined,
      selection.contextBefore,
      selection.contextAfter,
      (textEl) => mark(textEl),
    );
  if (!painted) mark(diagram);
  for (const label of diagram.querySelectorAll<HTMLElement>(`mark[${SELECTION_MARK_ATTRIBUTE}]`)) {
    applyMermaidHighlightStyles(label, theme, true);
  }
}

/** The ranges of `container`'s visible text that lie inside a diagram. */
function diagramRanges(
  container: HTMLElement,
  diagrams: readonly (HTMLElement | undefined)[],
): TextRange[] {
  const present = diagrams.filter((d): d is HTMLElement => d !== undefined);
  if (present.length === 0) return [];
  const ranges: TextRange[] = [];
  let position = 0;
  let open: TextRange | null = null;
  for (const node of collectVisibleTextNodes(container)) {
    const inDiagram = present.some((d) => d.contains(node));
    const end = position + node.data.length;
    if (inDiagram) {
      if (open) open.end = end;
      else open = { start: position, end };
    } else if (open) {
      ranges.push(open);
      open = null;
    }
    position = end;
  }
  if (open) ranges.push(open);
  return ranges;
}
