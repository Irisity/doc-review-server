import {
  DIFF_UNIT_ATTRIBUTE,
  DOCUMENT_CLASS,
  htmlFormat,
  ID_PREFIX,
  ROOT_CLASS,
  scopeCss,
} from '@doc-review/core';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, type MouseEvent } from 'react';
import { useMermaidRenderer } from '../hooks/useMermaidRenderer';
import {
  paintHighlights,
  showActiveThread,
  type Highlight,
  type SelectionHighlight,
} from '../lib/comment-highlights';
import { markDiagram } from '../lib/diagrams';
import { changedParagraphs, scrollToParagraph } from '../lib/change-steps';
import { paintDiffBlocks, paintDiffText, type PageDiff } from '../lib/diff-marks';
import { assignHeadingIds, uniqueSlugs } from '../lib/heading-slugs';
import { lineStartOffset } from '../lib/render-revision';
import { scrollToPlace, stickyBarsHeight, type ReadingPlace } from '../lib/reading-place';
import { DIFF_REMOVED_ATTRIBUTE } from '../lib/visible-text';
import type { TocHeading } from './TableOfContents';

/** Where to scroll once a revision is on the page. */
export interface ScrollTarget {
  /** A heading id, from a link's `#fragment`. */
  fragment?: string;
  /** A source line, counted from 1, from a link such as `plan.md:12`. */
  line?: number;
  /** A changed paragraph of the diff in view, counted from 0, as `changedParagraphs` lists them. */
  changedParagraph?: number;
  /** The reader's place in another view of the same document, which the page keeps. */
  place?: ReadingPlace;
}

/** A click on a link to a file in the same repository. */
export interface LocalLink {
  /**
   * The file's path from the repository's root, or the link's path as written
   * when it leads outside the repository.
   */
  path: string;
  fragment?: string;
  line?: number;
}

interface Props {
  /** The revision's sanitized HTML. */
  html: string;
  /** The revision's text, which line targets read. */
  source: string;
  /** The name of the format that rendered the revision, as `PageRevision` gives it. */
  format: string;
  theme: 'light' | 'dark';
  /** Where to scroll after this HTML is shown, or null to start at the top. */
  scrollTarget: ScrollTarget | null;
  onHeadings: (headings: TocHeading[]) => void;
  onLocalLink: (link: LocalLink) => void;
  /** Receives the article element, where the reader selects text to comment on. */
  articleRef?: React.RefObject<HTMLElement | null>;
  /** The threads to highlight. Keep the array stable: each new one repaints the article. */
  highlights?: readonly Highlight[];
  /** The selection a new comment is being written on, highlighted until the form closes. */
  selection?: SelectionHighlight | null;
  /** The thread whose highlights show as active. */
  activeThreadId?: string | null;
  /** A click on a thread's highlight. */
  onHighlightClick?: (threadId: string) => void;
  /** Runs after each repaint, with the threads whose quote the page could not find. */
  onPainted?: (unpainted: ReadonlySet<string>) => void;
  /** Runs after each repaint, with how many paragraphs the diff marked on the page. */
  onChangedParagraphs?: (count: number) => void;
  /** The diff to mark on this revision, which is its newer side, or null to show it in full. */
  diff?: PageDiff | null;
  /** The code of each Mermaid diagram, in source order. */
  diagramSources: readonly string[];
  /** The document's own CSS, as the format plugin gives it, or an empty string. */
  css: string;
  /** The addresses of the Google Fonts stylesheets that the document links. */
  fonts: readonly string[];
}

const NO_HIGHLIGHTS: readonly Highlight[] = [];

/**
 * Show one rendered revision. The component owns the article's DOM: it sets
 * the HTML itself, gives headings ids, and puts each Mermaid diagram in place
 * of its code block once the diagram is drawn.
 */
export const DocumentView = memo(function DocumentView({
  html,
  source,
  format,
  theme,
  scrollTarget,
  onHeadings,
  onLocalLink,
  articleRef,
  highlights = NO_HIGHLIGHTS,
  selection = null,
  activeThreadId = null,
  onHighlightClick,
  onPainted,
  onChangedParagraphs,
  diff = null,
  diagramSources,
  css,
  fonts,
}: Props) {
  const ownRef = useRef<HTMLElement>(null);
  const containerRef = articleRef ?? ownRef;
  const diagrams = useMermaidRenderer(diagramSources, theme);
  // The HTML the content effect last put in the article.
  const renderedHtml = useRef<string | null>(null);
  // The HTML the scroll effect last handled.
  const scrolledHtml = useRef<string | null>(null);
  // The target the page last scrolled to, or null when it scrolled to the
  // top or the reader has scrolled since.
  const scrolledTo = useRef<ScrollTarget | null>(null);

  const isHtml = format === htmlFormat.name;
  // The theme picks the document's dark or light rules, so a new theme
  // rewrites the CSS, which costs one parse of it.
  const scopedCss = useMemo(() => (css === '' ? '' : scopeCss(css, { theme })), [css, theme]);

  // The page loads the document's Google Fonts stylesheets while it shows the document.
  // The key holds the list as JSON, so no address can split into two.
  const fontsKey = JSON.stringify(fonts);
  useEffect(() => {
    const addresses = JSON.parse(fontsKey) as string[];
    const links = addresses.map((href) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      document.head.append(link);
      return link;
    });
    return () => {
      for (const link of links) link.remove();
    };
  }, [fontsKey]);

  // The outline lists the headings of the article on the page, so it must
  // empty when the article goes away.
  useLayoutEffect(() => () => onHeadings([]), [onHeadings]);

  // Once the reader scrolls by hand, the page stops returning to the target.
  useEffect(() => {
    const takeOver = () => {
      scrolledTo.current = null;
    };
    const events = ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const;
    for (const event of events) window.addEventListener(event, takeOver);
    return () => {
      for (const event of events) window.removeEventListener(event, takeOver);
    };
  }, []);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const htmlChanged = renderedHtml.current !== html;
    renderedHtml.current = html;
    container.innerHTML = html;
    if (format === htmlFormat.name) assignMissingHeadingIds(container);
    else assignHeadingIds(container);
    // The diff's offsets count the revision's text, which a drawn diagram changes.
    if (diff) paintDiffText(container, diff);
    // Every Mermaid code block counts toward a diagram's index, drawn or not,
    // because the server counts them all in source order.
    const diagramElements: HTMLElement[] = [];
    for (const pre of container.querySelectorAll('pre')) {
      const code = pre.querySelector('code.language-mermaid');
      if (!code) continue;
      const diagram = diagrams.get((code.textContent || '').trim());
      let element: HTMLElement = pre;
      if (diagram?.svg) {
        element = document.createElement('div');
        element.className = 'mermaid-block';
        // The SVG is already sanitized in mermaid-renderer.ts.
        element.innerHTML = diagram.svg;
        pre.replaceWith(element);
      } else if (diagram?.error) {
        element = document.createElement('div');
        element.className = 'mermaid-block mermaid-error';
        element.textContent = `The diagram can't be drawn: ${diagram.error}`;
        pre.replaceWith(element);
      }
      if (element !== pre) keepPageAttributes(pre, element);
      markDiagram(element, diagramElements.length);
      diagramElements.push(element);
    }
    // Removed blocks go in last, so they count toward neither the diagrams nor the outline.
    if (diff) paintDiffBlocks(container, diff);
    onChangedParagraphs?.(diff ? changedParagraphs(container).length : 0);
    onPainted?.(paintHighlights(container, highlights, diagramElements, selection));
    // The outline lists a slide of an HTML presentation by its first heading.
    const listedSlides = new Set<Element>();
    onHeadings(
      Array.from(container.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6'))
        .filter((h) => !h.closest(`[${DIFF_REMOVED_ATTRIBUTE}]`))
        .filter((h) => {
          if (!isHtml) return true;
          const slide = h.closest('section.slide');
          if (!slide) return true;
          if (listedSlides.has(slide)) return false;
          listedSlides.add(slide);
          return true;
        })
        .map((h) => ({
          id: h.id,
          text: h.textContent ?? '',
          level: Number(h.tagName.slice(1)),
        })),
    );
    // A diagram replaces a code block of another height, so the target the
    // page scrolled to moves. When the diagrams arrive, scroll to it again,
    // unless the reader has scrolled since.
    if (!htmlChanged && scrolledTo.current) scrollToTarget(container, source, scrolledTo.current);
  }, [
    html,
    source,
    format,
    diagrams,
    onHeadings,
    highlights,
    selection,
    onPainted,
    onChangedParagraphs,
    containerRef,
    diff,
    isHtml,
  ]);

  // The active thread's highlights get `data-active`, without a repaint.
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    showActiveThread(container, activeThreadId);
  }, [html, diagrams, highlights, selection, activeThreadId, containerRef, diff]);

  // The element in place of an HTML document's `html` element carries the
  // page's theme, as claude.ai tells its artifacts, so rules such as
  // `:root[data-theme=dark]` follow it. This effect runs after every repaint
  // of the content effect, because each repaint makes the element again.
  useLayoutEffect(() => {
    const root = containerRef.current?.firstElementChild;
    if (isHtml && root?.classList.contains(ROOT_CLASS)) root.setAttribute('data-theme', theme);
  }, [
    isHtml,
    theme,
    html,
    source,
    format,
    diagrams,
    onHeadings,
    highlights,
    selection,
    onPainted,
    containerRef,
    diff,
  ]);

  // Scroll to the target, or to the top when the revision has none, once per
  // revision shown. The same revision scrolls again only for a new link to a
  // target in it.
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const htmlChanged = scrolledHtml.current !== html;
    scrolledHtml.current = html;
    if (!htmlChanged && !scrollTarget) return;
    if (scrollTarget && scrollToTarget(container, source, scrollTarget)) {
      scrolledTo.current = scrollTarget;
    } else if (htmlChanged) {
      window.scrollTo?.({ top: 0 });
      scrolledTo.current = null;
    }
    // The source belongs to the HTML, and a diagram arriving changes neither.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html, scrollTarget]);

  function handleClick(event: MouseEvent<HTMLElement>) {
    const highlight = (event.target as Element).closest<HTMLElement>('[data-comment-ids]');
    const threadId = highlight?.dataset.commentIds?.split(',')[0];
    if (threadId && containerRef.current?.contains(highlight)) onHighlightClick?.(threadId);
    const anchor = (event.target as Element).closest('a');
    if (!anchor || !containerRef.current?.contains(anchor)) return;
    const markdownPath = anchor.getAttribute('data-mdr-local-md');
    const otherPath = anchor.getAttribute('data-mdr-local-other');
    if (markdownPath !== null || otherPath !== null) {
      event.preventDefault();
      const line = Number(anchor.getAttribute('data-mdr-line'));
      onLocalLink({
        path: markdownPath ?? otherPath ?? '',
        fragment: anchor.getAttribute('data-mdr-fragment') ?? undefined,
        line: Number.isSafeInteger(line) && line > 0 ? line : undefined,
      });
      return;
    }
    const href = anchor.getAttribute('href') ?? '';
    if (href.startsWith('#') && href.length > 1) {
      event.preventDefault();
      findTarget(containerRef.current, source, { fragment: href.slice(1) })?.scrollIntoView?.({
        block: 'start',
      });
    }
  }

  return (
    <>
      {scopedCss !== '' && <style>{scopedCss}</style>}
      <article
        ref={containerRef}
        onClick={handleClick}
        className={isHtml ? DOCUMENT_CLASS : 'doc-prose prose max-w-none'}
        // A diff leaves a window's height of space below the document, so a
        // step can scroll even the last changed paragraph to the top of the view.
        style={diff ? { paddingBottom: 'calc(100vh - var(--sticky-height, 0px))' } : undefined}
        aria-label="Document"
      />
    </>
  );
});

/**
 * Give each heading of an HTML document that has no id a slug of its text,
 * so the outline can link to it. A heading keeps the id its author gave it,
 * because the document's own links and CSS use that id.
 */
function assignMissingHeadingIds(container: HTMLElement): void {
  const headings = Array.from(container.querySelectorAll('h1, h2, h3, h4, h5, h6'));
  const slugs = uniqueSlugs(headings.map((heading) => heading.textContent || ''));
  headings.forEach((heading, index) => {
    if (heading.id || container.ownerDocument.getElementById(slugs[index])) return;
    heading.id = slugs[index];
  });
}

/**
 * Keep the attributes that the page and the document's links need on the
 * element that replaces a diagram's code block: the diff's unit mark, the
 * source span and the `id` that a link to the diagram names.
 */
function keepPageAttributes(from: Element, to: Element): void {
  for (const name of [DIFF_UNIT_ATTRIBUTE, 'data-src-start', 'data-src-end', 'id']) {
    const value = from.getAttribute(name);
    if (value !== null) to.setAttribute(name, value);
  }
}

/**
 * Scrolls to a target in the shown revision. Returns false, and scrolls
 * nothing, when the revision has no such target.
 */
function scrollToTarget(container: HTMLElement, source: string, target: ScrollTarget): boolean {
  if (target.place) return scrollToPlace(container, source, target.place, stickyBarsHeight());
  if (target.changedParagraph !== undefined) {
    const paragraph = changedParagraphs(container)[target.changedParagraph];
    if (paragraph) scrollToParagraph(paragraph, stickyBarsHeight(), scrollBehavior(target));
    return paragraph !== undefined;
  }
  const element = findTarget(container, source, target);
  element?.scrollIntoView?.({ block: 'start', behavior: scrollBehavior(target) });
  return element !== null;
}

/** The element a scroll target names in the shown revision, or null. */
function findTarget(container: HTMLElement, source: string, target: ScrollTarget): Element | null {
  if (target.fragment) {
    let id = target.fragment;
    try {
      id = decodeURIComponent(id);
    } catch {
      // Keep the fragment as written.
    }
    // An HTML document's ids carry the sanitizer's prefix, and a link from
    // another document names the id as its author wrote it.
    for (const candidate of [id, `${ID_PREFIX}${id}`]) {
      const byId = container.ownerDocument.getElementById(candidate);
      if (byId && container.contains(byId)) return byId;
    }
  }
  if (target.line !== undefined) {
    const offset = lineStartOffset(source, target.line);
    let best: Element | null = null;
    for (const block of container.querySelectorAll('[data-src-start]')) {
      if (Number(block.getAttribute('data-src-start')) <= offset) best = block;
    }
    return best;
  }
  return null;
}

/**
 * A step to a changed paragraph of the diff scrolls smoothly, as md-redline's diff does,
 * so the reader sees which way the document moved. Other targets, such as a
 * link to a heading, jump. A reader who asks the system for less motion gets
 * a jump every time.
 */
function scrollBehavior(target: ScrollTarget): ScrollBehavior {
  if (target.changedParagraph === undefined) return 'auto';
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  return reduced ? 'auto' : 'smooth';
}
