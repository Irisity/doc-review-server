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

export interface MermaidHighlightTheme {
  background: string;
  activeBackground: string;
  color: string;
  underline: string;
  activeUnderline: string;
  ring: string;
}

/**
 * Read the highlight colors from the page's CSS custom properties, which
 * `index.css` sets for each theme.
 */
export function getMermaidHighlightTheme(rootStyles: CSSStyleDeclaration): MermaidHighlightTheme {
  return {
    background: rootStyles.getPropertyValue('--mark-bg').trim(),
    activeBackground:
      rootStyles.getPropertyValue('--mark-bg-active').trim() ||
      rootStyles.getPropertyValue('--mark-bg').trim(),
    color: rootStyles.getPropertyValue('--ink').trim(),
    underline: rootStyles.getPropertyValue('--mark-line').trim(),
    activeUnderline:
      rootStyles.getPropertyValue('--mark-line-active').trim() ||
      rootStyles.getPropertyValue('--mark-line').trim(),
    ring: rootStyles.getPropertyValue('--mark-ring').trim(),
  };
}

export function applyMermaidHighlightStyles(
  el: HTMLElement,
  theme: MermaidHighlightTheme,
  active: boolean,
) {
  el.style.backgroundColor = active ? theme.activeBackground : theme.background;
  el.style.backgroundImage = 'none';
  el.style.color = theme.color;
  el.style.textDecoration = 'none';
  el.style.borderBottom = `2px solid ${active ? theme.activeUnderline : theme.underline}`;
  el.style.borderRadius = '2px';
  el.style.cursor = 'pointer';
  el.style.display = 'inline';
  el.style.lineHeight = 'inherit';
  el.style.padding = '0';
  el.style.transition = 'none';
  el.style.whiteSpace = 'pre-wrap';
  el.style.wordBreak = 'break-word';
  el.style.overflowWrap = 'break-word';
  el.style.maxWidth = '100%';
  el.style.outline = active ? `1px solid ${theme.ring}` : 'none';
  el.style.outlineOffset = '0';
  el.style.boxDecorationBreak = 'clone';
  el.style.setProperty('-webkit-box-decoration-break', 'clone');
}

const SVG_NS_HIGHLIGHT = 'http://www.w3.org/2000/svg';
const MERMAID_SVG_HIGHLIGHT_BG_CLASS = 'mermaid-svg-text-highlight-bg';

interface BBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Compute the bbox of characters [start, end) within an SVG text element
 *  using SVGTextContentElement APIs. Returns null if the range is invalid
 *  or the browser can't resolve character extents (e.g. offscreen). */
function getSvgCharRangeBBox(el: SVGElement, start: number, end: number): BBox | null {
  const text = el as unknown as SVGTextContentElement;
  if (typeof text.getNumberOfChars !== 'function') return null;
  let nChars: number;
  try {
    nChars = text.getNumberOfChars();
  } catch {
    return null;
  }
  const clampedStart = Math.max(0, Math.min(start, nChars));
  const clampedEnd = Math.max(clampedStart, Math.min(end, nChars));
  if (clampedEnd <= clampedStart) return null;

  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  try {
    for (let i = clampedStart; i < clampedEnd; i++) {
      const ext = text.getExtentOfChar(i);
      if (!Number.isFinite(ext.x) || !Number.isFinite(ext.width)) continue;
      x1 = Math.min(x1, ext.x);
      y1 = Math.min(y1, ext.y);
      x2 = Math.max(x2, ext.x + ext.width);
      y2 = Math.max(y2, ext.y + ext.height);
    }
  } catch {
    return null;
  }
  if (!Number.isFinite(x1) || !Number.isFinite(x2) || x2 <= x1) return null;
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

/** Style an SVG <text> element as commented and draw a highlight rect over
 *  a specific character range (or the whole element if no range is supplied).
 *
 *  SVG <text> can't contain HTML <mark> children, and it has no box model, so
 *  a "background highlight" is drawn as a sibling <rect> inserted immediately
 *  before the <text> element. The rect shares the text's coordinate space
 *  (same parent <g>) and is sized via getExtentOfChar for precision. */
export function applyMermaidSvgTextHighlight(
  el: SVGElement,
  theme: MermaidHighlightTheme,
  active: boolean,
  matchStart?: number,
  matchEnd?: number,
  /**
   * Disambiguator for the rects this call inserts. When multiple comments
   * target distinct substrings of the SAME `<text>` element (e.g. "POST" and
   * "/checkout" inside "POST /checkout"), each call must use a unique key so
   * later calls don't wipe the earlier rects. Defaults to undefined, which
   * keeps the legacy single-highlight-per-element behaviour.
   */
  highlightKey?: string,
) {
  // Styles that live on the <text> element itself can only apply to the
  // whole element — they'd be inconsistent with the per-character highlight
  // rect when the anchor is a substring. Keep only click affordance here;
  // the visual highlight is entirely carried by the sibling <rect>.
  el.style.cursor = 'pointer';

  const parent = el.parentNode as SVGElement | null;
  if (!parent || !('getBBox' in el)) return;

  // Belt-and-suspenders: remove any stale highlight from a previous pass
  // in the same render (e.g. if the same text element is hit twice). When a
  // highlightKey is supplied we only clear rects with that exact suffix so
  // sibling highlights on the same element survive.
  const textId =
    el.getAttribute('data-mdr-highlight-id') || `mdr-hl-${Math.random().toString(36).slice(2)}`;
  el.setAttribute('data-mdr-highlight-id', textId);
  const tag = highlightKey ? `${textId}-${highlightKey}` : textId;
  parent
    .querySelectorAll(`.${MERMAID_SVG_HIGHLIGHT_BG_CLASS}[data-mdr-highlight-for="${tag}"]`)
    .forEach((stale) => stale.remove());

  // Prefer a precise character-range bbox; fall back to the full element bbox
  // if range info isn't supplied or the API isn't available.
  let bbox: BBox | null = null;
  if (matchStart != null && matchEnd != null) {
    bbox = getSvgCharRangeBBox(el, matchStart, matchEnd);
  }
  if (!bbox) {
    try {
      const full = (el as unknown as SVGGraphicsElement).getBBox();
      bbox = { x: full.x, y: full.y, width: full.width, height: full.height };
    } catch {
      return;
    }
  }
  if (!bbox.width || !bbox.height) return;

  // Mirror the inline `<mark>` look: a soft background tint plus an underline.
  // SVG can't use text-decoration the way HTML can, so we draw two sibling
  // rects — a subtle background behind the text, and a thin bar at the
  // baseline that plays the role of the underline.
  const padX = 3;
  const padY = 1;

  // Mermaid injects its own CSS that styles `rect` elements (theme node fills).
  // Those rules win over our SVG `fill` attribute, which would silently reset
  // our highlights to the diagram's node fill colour. Use inline `style="fill"`
  // — inline styles beat CSS rules at the same specificity level — and an
  // !important guard so future theme changes don't accidentally win again.
  const bg = document.createElementNS(SVG_NS_HIGHLIGHT, 'rect');
  bg.classList.add(MERMAID_SVG_HIGHLIGHT_BG_CLASS);
  bg.setAttribute('data-mdr-highlight-for', tag);
  bg.setAttribute('x', String(bbox.x - padX));
  bg.setAttribute('y', String(bbox.y - padY));
  bg.setAttribute('width', String(bbox.width + padX * 2));
  bg.setAttribute('height', String(bbox.height + padY * 2));
  bg.setAttribute('rx', '2');
  bg.setAttribute('ry', '2');
  bg.setAttribute('pointer-events', 'none');
  bg.setAttribute('data-mdr-highlight-part', 'background');
  setMermaidSvgTextHighlightActive(bg, theme, active);
  parent.insertBefore(bg, el);

  const underline = document.createElementNS(SVG_NS_HIGHLIGHT, 'rect');
  underline.classList.add(MERMAID_SVG_HIGHLIGHT_BG_CLASS);
  underline.setAttribute('data-mdr-highlight-for', tag);
  underline.setAttribute('x', String(bbox.x - padX));
  underline.setAttribute('y', String(bbox.y + bbox.height + padY));
  underline.setAttribute('width', String(bbox.width + padX * 2));
  underline.setAttribute('pointer-events', 'none');
  underline.setAttribute('data-mdr-highlight-part', 'underline');
  setMermaidSvgTextHighlightActive(underline, theme, active);
  parent.insertBefore(underline, el);
}

/**
 * Restyle a rect that `applyMermaidSvgTextHighlight` drew as active or not,
 * without drawing it again. The rect's `data-mdr-highlight-part` says whether
 * it is the background or the underline.
 */
export function setMermaidSvgTextHighlightActive(
  rect: SVGElement,
  theme: MermaidHighlightTheme,
  active: boolean,
): void {
  const accent = active ? theme.activeUnderline : theme.underline;
  if (rect.getAttribute('data-mdr-highlight-part') === 'underline') {
    rect.setAttribute(
      'style',
      `fill: ${accent} !important; fill-opacity: 1 !important; stroke: none !important;`,
    );
    rect.setAttribute('height', String(active ? 2.5 : 2));
  } else {
    rect.setAttribute(
      'style',
      `fill: ${accent} !important; fill-opacity: ${active ? 0.2 : 0.12} !important; stroke: none !important;`,
    );
  }
}

/**
 * Highlight a whole diagram for the comments in `ids`, when the page can't
 * find their label in it. The diagram's element gets the ids in
 * `data-comment-ids`, as a `<mark>` does, so a click on the diagram opens the
 * comment and the comment's card lines up with the diagram. `index.css` draws
 * the highlight as an outline. Ids already on the element stay.
 */
export function highlightWholeDiagram(element: HTMLElement, ids: readonly string[]): void {
  const existing = element.dataset.commentIds ? element.dataset.commentIds.split(',') : [];
  for (const id of ids) {
    if (!existing.includes(id)) existing.push(id);
  }
  element.dataset.commentIds = existing.join(',');
  element.classList.add(WHOLE_DIAGRAM_HIGHLIGHT_CLASS);
}

/** The class `highlightWholeDiagram` adds, which `index.css` styles. */
export const WHOLE_DIAGRAM_HIGHLIGHT_CLASS = 'diagram-comment-highlight';
