import { memo, useEffect, useLayoutEffect, useRef, type MouseEvent } from 'react';
import { useMermaidRenderer } from '../hooks/useMermaidRenderer';
import { assignHeadingIds } from '../lib/heading-slugs';
import { lineStartOffset } from '../lib/render-revision';
import type { TocHeading } from './TableOfContents';

/** Where to scroll once a revision is on the page. */
export interface ScrollTarget {
  /** A heading id, from a link's `#fragment`. */
  fragment?: string;
  /** A source line, counted from 1, from a link such as `plan.md:12`. */
  line?: number;
}

/** A click on a link to a file in the same repository. */
export interface LocalLink {
  /** The file's path from the repository's root. */
  path: string;
  /** True when the link names a markdown file the review may hold. */
  markdown: boolean;
  fragment?: string;
  line?: number;
}

interface Props {
  /** The revision's sanitized HTML. */
  html: string;
  /** The revision's text, which diagrams and line targets read. */
  source: string;
  theme: 'light' | 'dark';
  /** Where to scroll after this HTML is shown, or null to start at the top. */
  scrollTarget: ScrollTarget | null;
  onHeadings: (headings: TocHeading[]) => void;
  onLocalLink: (link: LocalLink) => void;
}

/**
 * Show one rendered revision. The component owns the article's DOM: it sets
 * the HTML itself, gives headings ids, and puts each Mermaid diagram in place
 * of its code block once the diagram is drawn.
 */
export const DocumentView = memo(function DocumentView({
  html,
  source,
  theme,
  scrollTarget,
  onHeadings,
  onLocalLink,
}: Props) {
  const containerRef = useRef<HTMLElement>(null);
  const diagrams = useMermaidRenderer(source, theme);
  // The HTML the content effect last put in the article.
  const renderedHtml = useRef<string | null>(null);
  // The HTML the scroll effect last handled.
  const scrolledHtml = useRef<string | null>(null);
  // The target the page last scrolled to, or null when it scrolled to the
  // top or the reader has scrolled since.
  const scrolledTo = useRef<ScrollTarget | null>(null);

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
    assignHeadingIds(container);
    for (const pre of container.querySelectorAll('pre')) {
      const code = pre.querySelector('code.language-mermaid');
      const diagram = code && diagrams.get((code.textContent || '').trim());
      if (diagram?.svg) {
        const wrapper = document.createElement('div');
        wrapper.className = 'mermaid-block';
        // The SVG is already sanitized in mermaid-renderer.ts.
        wrapper.innerHTML = diagram.svg;
        pre.replaceWith(wrapper);
      } else if (diagram?.error) {
        const error = document.createElement('div');
        error.className = 'mermaid-block mermaid-error';
        error.textContent = `The diagram can't be drawn: ${diagram.error}`;
        pre.replaceWith(error);
      }
    }
    onHeadings(
      Array.from(container.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')).map((h) => ({
        id: h.id,
        text: h.textContent ?? '',
        level: Number(h.tagName.slice(1)),
      })),
    );
    // A diagram replaces a code block of another height, so the target the
    // page scrolled to moves. When the diagrams arrive, scroll to it again,
    // unless the reader has scrolled since.
    if (!htmlChanged && scrolledTo.current) {
      findTarget(container, source, scrolledTo.current)?.scrollIntoView?.({ block: 'start' });
    }
  }, [html, source, diagrams, onHeadings]);

  // Scroll to the target, or to the top when the revision has none, once per
  // revision shown. The same revision scrolls again only for a new link to a
  // target in it.
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const htmlChanged = scrolledHtml.current !== html;
    scrolledHtml.current = html;
    if (!htmlChanged && !scrollTarget) return;
    const target = scrollTarget && findTarget(container, source, scrollTarget);
    if (target) {
      target.scrollIntoView?.({ block: 'start' });
      scrolledTo.current = scrollTarget;
    } else if (htmlChanged) {
      window.scrollTo?.({ top: 0 });
      scrolledTo.current = null;
    }
    // The source belongs to the HTML, and a diagram arriving changes neither.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html, scrollTarget]);

  function handleClick(event: MouseEvent<HTMLElement>) {
    const anchor = (event.target as Element).closest('a');
    if (!anchor || !containerRef.current?.contains(anchor)) return;
    const markdownPath = anchor.getAttribute('data-mdr-local-md');
    const otherPath = anchor.getAttribute('data-mdr-local-other');
    if (markdownPath !== null || otherPath !== null) {
      event.preventDefault();
      const line = Number(anchor.getAttribute('data-mdr-line'));
      onLocalLink({
        path: markdownPath ?? otherPath ?? '',
        markdown: markdownPath !== null,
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
    <article
      ref={containerRef}
      onClick={handleClick}
      className="doc-prose prose max-w-none"
      aria-label="Document"
    />
  );
});

/** The element a scroll target names in the shown revision, or null. */
function findTarget(container: HTMLElement, source: string, target: ScrollTarget): Element | null {
  if (target.fragment) {
    let id = target.fragment;
    try {
      id = decodeURIComponent(id);
    } catch {
      // Keep the fragment as written.
    }
    const byId = container.ownerDocument.getElementById(id);
    if (byId && container.contains(byId)) return byId;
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
