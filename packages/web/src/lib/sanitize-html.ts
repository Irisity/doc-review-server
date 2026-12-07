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

import DOMPurify from 'dompurify';

/**
 * Second sanitization layer for rendered markdown HTML. rehype-sanitize in
 * the markdown pipeline is the primary sanitizer; this catches anything that
 * slips through a remark/rehype bypass. The two allowlists must stay in sync:
 * an attribute the pipeline emits but DOMPurify strips silently disappears
 * from the viewer (that is how external links lost their target="_blank").
 */
export function sanitizeRenderedMarkdown(html: string): string {
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    ADD_TAGS: ['mark'],
    // DOMPurify's default allowlist has rel but not target, so without this
    // the target="_blank" the pipeline puts on external links gets stripped.
    ADD_ATTR: [
      'target',
      'data-mdr-local-md',
      'data-mdr-fragment',
      'data-mdr-line',
      'data-mdr-local-other',
      // Blocks carry the markdown offsets they came from, which Copy as
      // Markdown slices by. Listed rather than left to DOMPurify's
      // ALLOW_DATA_ATTR default, so the allowlist states the dependency.
      'data-src-start',
      'data-src-end',
    ],
    // DOMPurify lets every other data-* attribute through. The web client
    // writes data-comment-ids on the highlights it adds after sanitizing, so a
    // document that writes its own would fake a comment's highlight. It writes
    // the data-diff-* attributes on the marks of a diff, which a document
    // must not fake either.
    FORBID_ATTR: ['data-comment-ids', 'data-diff-change', 'data-diff-added', 'data-diff-removed'],
  });
}
