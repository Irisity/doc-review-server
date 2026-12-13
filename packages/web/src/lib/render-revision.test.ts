import { describe, expect, it } from 'vitest';
import {
  lineStartOffset,
  pageDiff,
  pageHtml,
  renderRevision,
  renderRevisionHtml,
} from './render-revision';

describe('renderRevisionHtml', () => {
  it('resolves links against the document path and keeps highlighting through the sanitizer', () => {
    const html = renderRevisionHtml(
      'See [the design](../design.md).\n\n```js\nlet x = 1;\n```\n',
      'docs/plans/m2.md',
    );
    expect(html).toContain('data-mdr-local-md="docs/design.md"');
    expect(html).toContain('hljs-keyword');
  });
});

describe('renderRevision', () => {
  it('renders a document whose path ends in .html as HTML, with its diagrams for Mermaid', () => {
    const page = renderRevision(
      '<html><body><h1 id="top">Report</h1><pre class="mermaid">graph LR\n  A --> B</pre></body></html>',
      'docs/report.html',
    );
    expect(page.html).toContain('<h1 id="user-content-top"');
    expect(page.html).toContain('class="doc-html-root"');
    expect(page.diagramSources).toEqual(['graph LR\n  A --> B']);
  });

  it('names the format, and gives a markdown document its diagram sources too', () => {
    const page = renderRevision('```mermaid\ngraph LR\n```\n', 'docs/plan.md');
    expect(page.format).toBe('markdown');
    expect(page.diagramSources).toEqual(['graph LR']);
  });

  it('counts a markdown diagram inside a blockquote, as the server does', () => {
    const page = renderRevision('> ```mermaid\n> graph LR\n> ```\n', 'docs/plan.md');
    expect(page.diagramSources).toEqual(['graph LR']);
  });
});

describe('pageDiff', () => {
  it("shows a removed block's images as the older revision named them", () => {
    const older = renderRevision('Kept.\n\n![old](chart.png)\n', 'plan.md', (src) =>
      src === 'chart.png' ? '/images/older' : undefined,
    );
    const newer = renderRevision('Kept.\n', 'plan.md', () => '/images/newer');

    const diff = pageDiff(older, newer, 'plan.md');

    expect(diff.removedHtml.join('')).toContain('src="/images/older"');
  });

  it("resolves a removed block's reference-style image with the older revision's definition", () => {
    const older = renderRevision(
      'Kept.\n\n![Chart][chart]\n\n[chart]: chart.png\n',
      'plan.md',
      (src) => (src === 'chart.png' ? '/images/older' : undefined),
    );
    const newer = renderRevision('Kept.\n', 'plan.md', () => '/images/newer');

    const diff = pageDiff(older, newer, 'plan.md');

    expect(diff.removedHtml.join('')).toContain('src="/images/older"');
  });

  it('shows every block of a removed markdown run', () => {
    const older = renderRevision('Kept.\n\nGone one.\n\nGone two.\n', 'plan.md');
    const newer = renderRevision('Kept.\n', 'plan.md');

    const diff = pageDiff(older, newer, 'plan.md');

    expect(diff.removedHtml.join('')).toContain('Gone one.');
    expect(diff.removedHtml.join('')).toContain('Gone two.');
  });

  it("shows a removed HTML block's images as the older revision named them", () => {
    const older = renderRevision(
      '<p>Kept.</p><p><img src="chart.png" alt="old"></p>',
      'report.html',
      (src) => (src === 'chart.png' ? '/images/older' : undefined),
    );
    const newer = renderRevision('<p>Kept.</p>', 'report.html', () => '/images/newer');

    const diff = pageDiff(older, newer, 'report.html');

    expect(diff.diff.removedUnits.some((removed) => removed.context !== undefined)).toBe(true);
    expect(diff.removedHtml.join('')).toContain('src="/images/older"');
  });
});

describe('pageHtml', () => {
  const html = '<svg><line style="stroke: red"></line></svg><p data-l="x">y</p>';

  it('keeps inline SVG and its styles for an HTML document', () => {
    const page = pageHtml(html, 'html');
    expect(page).toContain('<line');
    expect(page).toContain('style="stroke: red"');
  });

  it('uses the markdown sanitizer for a markdown document, which drops the SVG', () => {
    expect(pageHtml(html, 'markdown')).not.toContain('<line');
  });
});

describe('lineStartOffset', () => {
  it('gives the offset where a line starts', () => {
    expect(lineStartOffset('one\ntwo\nthree', 3)).toBe(8);
  });

  it('gives zero for the first line', () => {
    expect(lineStartOffset('one\ntwo', 1)).toBe(0);
  });

  it('gives the end of the text for a line past the end', () => {
    expect(lineStartOffset('one\ntwo', 9)).toBe(7);
  });
});
