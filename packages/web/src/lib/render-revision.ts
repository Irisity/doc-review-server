import { diffRevisions, markdownFormat, type RenderedRevision } from '@doc-review/core';
import type { PageDiff } from './diff-marks';
import { highlightCode } from './highlight';
import { sanitizeRenderedMarkdown } from './sanitize-html';

/** A revision rendered for the page, with what its diff with another revision needs. */
export interface PageRevision {
  /** The HTML the page shows, with code highlighted and sanitized a second time. */
  html: string;
  content: string;
  rendered: RenderedRevision;
}

/**
 * Render a revision's text for the page. `path` is the document's path from
 * its repository's root, which local links resolve against.
 */
export function renderRevision(content: string, path: string): PageRevision {
  const rendered = markdownFormat.render(content, { path });
  return { html: sanitizeRenderedMarkdown(highlightCode(rendered.html)), content, rendered };
}

/** Render a revision's text for the page, and give only its HTML. */
export function renderRevisionHtml(content: string, path: string): string {
  return renderRevision(content, path).html;
}

/**
 * The diff from `older` to `newer`, two revisions of the document at `path`,
 * ready for the page to paint on the newer revision.
 */
export function pageDiff(older: PageRevision, newer: PageRevision, path: string): PageDiff {
  const diff = diffRevisions(
    { source: older.content, ...older.rendered },
    { source: newer.content, ...newer.rendered },
  );
  return {
    diff,
    unitCount: newer.rendered.units.length,
    removedHtml: diff.removedUnits.map((removed) => renderRevisionHtml(removed.source, path)),
  };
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
