import { describe, expect, it } from 'vitest';
import { sanitizeRenderedHtml } from './sanitize-html-document';
import { sanitizeRenderedMarkdown } from './sanitize-html';

describe('sanitizeRenderedHtml', () => {
  it('keeps inline SVG with its markers and styles', () => {
    const html = sanitizeRenderedHtml(
      '<svg viewBox="0 0 10 10" id="user-content-map"><defs><marker id="user-content-arrow" refX="9" orient="auto"><path d="M0,0 L10,5"></path></marker></defs>' +
        '<line marker-end="url(#user-content-arrow)" style="stroke: red"></line><use href="#user-content-arrow"></use></svg>',
    );
    expect(html).toContain('<marker');
    expect(html).toContain('marker-end="url(#user-content-arrow)"');
    expect(html).toContain('<use href="#user-content-arrow"');
    expect(html).toContain('style="stroke: red"');
  });

  it("keeps the document's own data attributes and the ones core writes, and drops the rest", () => {
    const html = sanitizeRenderedHtml(
      '<p data-l="Cost" data-src-start="1" data-src-end="2" data-diff-unit="" ' +
        'data-comment-ids="c_1" data-diff-added="" data-preserve-selection="">x</p>',
    );
    expect(html).toContain('data-l="Cost"');
    expect(html).toContain('data-src-start="1"');
    expect(html).toContain('data-diff-unit=""');
    expect(html).not.toMatch(/data-comment-ids|data-diff-added|data-preserve-selection/);
  });

  it('drops a use element that draws a file, and embedded content and form controls', () => {
    const html = sanitizeRenderedHtml(
      '<svg><use href="other.svg#shape"></use><image href="x.png"></image></svg><input><button>b</button>',
    );
    expect(html).not.toMatch(/other\.svg|<image|<input|<button/);
  });

  it('keeps an image with a data address or a relative path, and drops a remote one', () => {
    const html = sanitizeRenderedHtml(
      '<img src="https://example.com/a.png" alt="a"><img src="//example.com/b.png" alt="b">' +
        '<img src="data:image/png;base64,AA==" alt="c"><img src="figures/d.png" alt="d">',
    );
    expect(html).not.toContain('example.com');
    expect(html).toContain('src="data:image/png;base64,AA=="');
    expect(html).toContain('src="figures/d.png"');
  });

  it("does not run the HTML sanitizer's reserved-attribute hook for markdown", () => {
    // The HTML sanitizer's hook exists once it has run. `data-testid` is
    // reserved, so the hook drops it, and the markdown configuration allows it.
    sanitizeRenderedHtml('<p>x</p>');
    expect(sanitizeRenderedMarkdown('<p data-testid="t">y</p>')).toContain('data-testid');
  });
});
