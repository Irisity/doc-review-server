import { render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DocumentView, type ScrollTarget } from './DocumentView';
import { DIFF_ADDED_ATTRIBUTE } from '../lib/diff-marks';
import type { Highlight } from '../lib/comment-highlights';
import type { TocHeading } from './TableOfContents';
import { pageDiff, renderRevision } from '../lib/render-revision';

// The diagram renderer stands in for Mermaid, so a test can draw a diagram
// without loading the library.
vi.mock('../lib/mermaid-renderer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/mermaid-renderer')>()),
  renderMermaidBlock: vi.fn(async () => ({ svg: '<svg data-testid="diagram"></svg>' })),
}));

const page = (body: string) => `<html><body>${body}</body></html>`;

interface ShowOptions {
  older?: string;
  scrollTarget?: ScrollTarget;
  theme?: 'light' | 'dark';
  onHeadings?: (headings: TocHeading[]) => void;
  highlights?: readonly Highlight[];
}

/** The view of `content`, a revision of the document at `path`, with an optional diff and scroll target. */
function view(content: string, path: string, options: ShowOptions = {}) {
  const shown = renderRevision(content, path);
  const diff = options.older ? pageDiff(renderRevision(options.older, path), shown, path) : null;
  return (
    <DocumentView
      html={shown.html}
      source={content}
      format={shown.format}
      diagramSources={shown.diagramSources}
      css={shown.rendered.css}
      fonts={shown.rendered.fonts}
      theme={options.theme ?? 'light'}
      scrollTarget={options.scrollTarget ?? null}
      onHeadings={options.onHeadings ?? vi.fn()}
      onLocalLink={vi.fn()}
      highlights={options.highlights}
      diff={diff}
    />
  );
}

/** Show `content`, a revision of the document at `path`. */
function show(content: string, path: string, options: ShowOptions = {}) {
  return render(view(content, path, options));
}

afterEach(() => {
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

describe('DocumentView on an HTML document with a diagram', () => {
  const diagram = '<pre class="mermaid" id="flow">graph LR\n  A --> B</pre>';

  it('keeps the diff mark and the id on the drawn diagram, so the diff and links still find it', async () => {
    const { container } = show(page(`${diagram}<p>A new line.</p>`), 'report.html', {
      older: page(diagram),
    });

    await waitFor(() => expect(container.querySelector('.mermaid-block')).not.toBeNull());
    const drawn = container.querySelector('.mermaid-block')!;
    expect(drawn.hasAttribute('data-diff-unit')).toBe(true);
    expect(drawn.id).toBe('user-content-flow');
    const added = container.querySelectorAll(`[${DIFF_ADDED_ATTRIBUTE}]`);
    expect(Array.from(added, (el) => el.textContent)).toEqual(['A new line.']);
  });
});

describe('DocumentView headings', () => {
  it('keeps the id an HTML heading has, and gives a heading without one a slug', () => {
    const { container } = show(page('<h2 id="route">Route</h2><h2>No id</h2>'), 'report.html');

    const ids = Array.from(container.querySelectorAll('h2'), (heading) => heading.id);
    expect(ids).toEqual(['user-content-route', 'no-id']);
  });

  it('gives every heading of a markdown document a slug, even one that holds an id of its own', () => {
    const { container } = show('## Route\n\n<h2 id="custom">Custom</h2>\n', 'notes.md');

    const ids = Array.from(container.querySelectorAll('h2'), (heading) => heading.id);
    expect(ids).toEqual(['route', 'custom']);
  });
});

describe('DocumentView headings in a presentation', () => {
  it('lists each slide by its first heading, and a heading outside the slides as usual', () => {
    const onHeadings = vi.fn();
    show(
      page(
        '<section class="slide"><h1>Intro</h1><h2>Aim</h2></section>' +
          '<section class="slide"><h2>Costs</h2><h3>Fuel</h3></section>' +
          '<h2>Appendix</h2>',
      ),
      'deck.html',
      { onHeadings },
    );

    const listed = onHeadings.mock.calls.at(-1)![0] as TocHeading[];
    expect(listed.map((heading) => heading.text)).toEqual(['Intro', 'Costs', 'Appendix']);
    expect(listed.map((heading) => heading.level)).toEqual([1, 2, 2]);
  });
});

describe('DocumentView scroll targets', () => {
  it('finds the prefixed id of an HTML document when a link names the fragment as the author wrote it', () => {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;

    show(page('<h2 id="costs">Costs</h2><p>Text.</p>'), 'report.html', {
      scrollTarget: { fragment: 'costs' },
    });

    expect(scrolled).toHaveBeenCalled();
    expect((scrolled.mock.contexts[0] as Element).id).toBe('user-content-costs');
  });
});

describe('DocumentView styles', () => {
  const fonts = 'https://fonts.googleapis.com/css2?family=Inter';
  const styled =
    `<html><head><link rel="stylesheet" href="${fonts}">` +
    '<style>@media (prefers-color-scheme: dark) { p { color: white } } h2 { color: red }</style>' +
    '</head><body><h2>Costs</h2><p>Fuel</p></body></html>';

  it("gives an HTML document its own scoped CSS, the page's theme and its fonts, outside the page's typography", () => {
    const { container, unmount } = show(styled, 'report.html', { theme: 'dark' });

    const article = container.querySelector('article')!;
    expect(article.className).toBe('html-document');
    expect(article.firstElementChild!.getAttribute('data-theme')).toBe('dark');
    expect(container.querySelector('style')!.textContent).toBe(
      '.html-document p{color:white}.html-document h2{color:red}',
    );
    expect(document.head.querySelector(`link[href="${fonts}"]`)).not.toBeNull();

    unmount();
    expect(document.head.querySelector(`link[href="${fonts}"]`)).toBeNull();
  });

  it('reruns the CSS rewrite and resets data-theme when the theme changes, and keeps data-theme through a repaint', () => {
    const dark = '@media (prefers-color-scheme: dark) { p { color: red } }';
    const content = `<html><head><style>h2{color:blue}${dark}</style></head><body><h2>Costs</h2><p>Fuel</p></body></html>`;
    const { container, rerender } = show(content, 'report.html', { theme: 'light' });
    const article = container.querySelector('article')!;
    expect(container.querySelector('style')!.textContent).not.toContain('color:red');
    expect(article.firstElementChild!.getAttribute('data-theme')).toBe('light');

    rerender(view(content, 'report.html', { theme: 'dark' }));
    expect(container.querySelector('style')!.textContent).toContain('color:red');
    expect(article.firstElementChild!.getAttribute('data-theme')).toBe('dark');

    // A new highlights list repaints the article, which makes the element in
    // place of `html` again.
    const before = article.firstElementChild;
    rerender(view(content, 'report.html', { theme: 'dark', highlights: [] }));
    expect(article.firstElementChild).not.toBe(before);
    expect(article.firstElementChild!.getAttribute('data-theme')).toBe('dark');
  });

  // The new style text has the length of the old, so the body keeps its source offsets and the
  // rendered HTML stays equal. Only the source differs.
  it('keeps data-theme when a new revision changes only the head', () => {
    const revision = (rule: string) =>
      `<html><head><style>${rule}</style></head><body><h2>Costs</h2></body></html>`;
    // One callback for both renders, so that only the source changes the effects' inputs.
    const onHeadings = vi.fn();
    const options = { theme: 'dark', onHeadings } as const;
    const { container, rerender } = show(revision('h2{color:blue}'), 'report.html', options);
    const article = container.querySelector('article')!;
    const before = article.firstElementChild;

    rerender(view(revision('h2{color:teal}'), 'report.html', options));

    expect(article.firstElementChild).not.toBe(before);
    expect(article.firstElementChild!.getAttribute('data-theme')).toBe('dark');
  });

  it("keeps the page's typography on a markdown document, with no CSS of its own", () => {
    const { container } = show('# Plan\n\nText.\n', 'plan.md');

    expect(container.querySelector('article')!.className).toBe('doc-prose prose max-w-none');
    expect(container.querySelector('style')).toBeNull();
  });
});
