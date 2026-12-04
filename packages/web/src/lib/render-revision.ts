import { markdownFormat } from '@doc-review/core';
import { highlightCode } from './highlight';
import { sanitizeRenderedMarkdown } from './sanitize-html';

/**
 * Render a revision's text for the page: the format's HTML, with code
 * highlighted and sanitized a second time. `path` is the document's path from
 * its repository's root, which local links resolve against.
 */
export function renderRevisionHtml(content: string, path: string): string {
  const { html } = markdownFormat.render(content, { path });
  return sanitizeRenderedMarkdown(highlightCode(html));
}

/**
 * The offset in `source` where line `line` starts, counting lines from 1. A
 * line past the end gives the source's length.
 */
export function lineStartOffset(source: string, line: number): number {
  let offset = 0;
  for (let current = 1; current < line; current++) {
    const next = source.indexOf('\n', offset);
    if (next < 0) return source.length;
    offset = next + 1;
  }
  return offset;
}
