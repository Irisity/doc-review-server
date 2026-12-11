import { render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DocumentView, type ScrollTarget } from './DocumentView';
import { DIFF_ADDED_ATTRIBUTE } from '../lib/diff-marks';
import { pageDiff, renderRevision } from '../lib/render-revision';

// The diagram renderer stands in for Mermaid, so a test can draw a diagram
// without loading the library.
vi.mock('../lib/mermaid-renderer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/mermaid-renderer')>()),
  renderMermaidBlock: vi.fn(async () => ({ svg: '<svg data-testid="diagram"></svg>' })),
}));

const page = (body: string) => `<html><body>${body}</body></html>`;

/** Show `content`, a revision of the document at `path`, with an optional diff and scroll target. */
function show(
  content: string,
  path: string,
  options: { older?: string; scrollTarget?: ScrollTarget } = {},
) {
  const shown = renderRevision(content, path);
  const diff = options.older ? pageDiff(renderRevision(options.older, path), shown, path) : null;
  return render(
    <DocumentView
      html={shown.html}
      source={content}
      format={shown.format}
      diagramSources={shown.diagramSources}
      theme="light"
      scrollTarget={options.scrollTarget ?? null}
      onHeadings={vi.fn()}
      onLocalLink={vi.fn()}
      diff={diff}
    />,
  );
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
