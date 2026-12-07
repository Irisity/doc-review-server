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

// @vitest-environment jsdom

import { describe, it, expect } from 'vitest';
import { renderMarkdown } from '@doc-review/core';
import { sanitizeRenderedMarkdown } from './sanitize-html';

/**
 * Full production render path: markdown → rehype pipeline → DOMPurify.
 * pipeline.test.ts covers the pipeline output alone; these tests exist
 * because DOMPurify can silently strip attributes the pipeline emitted.
 */
function renderAndSanitize(markdown: string, filePath?: string): string {
  return sanitizeRenderedMarkdown(renderMarkdown(markdown, filePath));
}

describe('sanitizeRenderedMarkdown on pipeline output', () => {
  it('keeps target="_blank" on external links', () => {
    const html = renderAndSanitize('[docs](https://example.com/docs)');
    expect(html).toContain('target="_blank"');
  });

  it('keeps rel="noopener noreferrer" on external links', () => {
    const html = renderAndSanitize('[docs](https://example.com/docs)');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it('keeps target="_blank" on bare autolinks', () => {
    const html = renderAndSanitize('see https://example.com');
    expect(html).toContain('target="_blank"');
  });

  it('keeps local-md data attributes on local links', () => {
    const html = renderAndSanitize('[spec](./other.md#intro)', 'docs/readme.md');
    expect(html).toContain('data-mdr-local-md="docs/other.md"');
    expect(html).toContain('data-mdr-fragment="intro"');
  });

  it('strips a data-comment-ids attribute from any element, so a document cannot fake a highlight', () => {
    const html = sanitizeRenderedMarkdown(
      '<mark data-comment-ids="c1,c2">hi</mark><span data-comment-ids="c3">x</span>',
    );
    expect(html).toContain('hi</mark>');
    expect(html).not.toContain('data-comment-ids');
  });

  it('strips the data-diff-* attributes, so a document cannot fake a change', () => {
    const html = sanitizeRenderedMarkdown(
      '<ins data-diff-change="0">new</ins><del data-diff-removed="">old</del><p data-diff-added="">x</p>',
    );
    expect(html).toContain('new</ins>');
    expect(html).not.toContain('data-diff-');
  });

  it('still strips script tags and event handlers', () => {
    const html = sanitizeRenderedMarkdown(
      '<a href="https://example.com" target="_blank" onclick="alert(1)">x</a><script>alert(2)</script>',
    );
    expect(html).not.toContain('onclick');
    expect(html).not.toContain('<script');
  });
});

describe('source position attributes', () => {
  it('keeps data-src-start / data-src-end, which the copy path slices by', () => {
    // The two allowlists have to stay in sync: an attribute the pipeline emits
    // and DOMPurify strips disappears silently, and Copy as Markdown would
    // quietly stop finding any source span at all.
    const html = '<p data-src-start="12" data-src-end="34">text</p>';
    const out = sanitizeRenderedMarkdown(html);
    expect(out).toContain('data-src-start="12"');
    expect(out).toContain('data-src-end="34"');
  });
});

describe('highlighted code', () => {
  it('keeps the hljs-* classes that code highlighting adds', () => {
    const out = sanitizeRenderedMarkdown(
      '<pre><code class="hljs language-ts"><span class="hljs-keyword">const</span> x</code></pre>',
    );
    expect(out).toContain('<span class="hljs-keyword">const</span>');
  });
});
