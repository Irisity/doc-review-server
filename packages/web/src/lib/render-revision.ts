import {
  diffRevisions,
  formatFor,
  htmlFormat,
  type ImageAddress,
  markdownFormat,
  markdownRunSource,
  type RenderedRevision,
} from '@doc-review/core';
import type { PageDiff } from './diff-marks';
import { highlightCode } from './highlight';
import { sanitizeRenderedMarkdown } from './sanitize-html';
import { sanitizeRenderedHtml } from './sanitize-html-document';

/** A revision rendered for the page, with what its diff with another revision needs. */
export interface PageRevision {
  /** The HTML the page shows, with code highlighted and sanitized a second time. */
  html: string;
  content: string;
  rendered: RenderedRevision;
  /** The name of the format that rendered the revision, such as `markdown` or `html`. */
  format: string;
  /** The code of each Mermaid diagram, in source order, as the server counts the diagrams. */
  diagramSources: string[];
  /** The address of each image of the revision, which its removed blocks in a diff use too. */
  imageUrl?: ImageAddress;
}

/**
 * The HTML the page shows for a revision that the plugin named `format`
 * rendered to `html`, sanitized a second time. A markdown document's code
 * gets highlighted first. An HTML document's code keeps its author's styles.
 */
export function pageHtml(html: string, format: string): string {
  return format === htmlFormat.name
    ? sanitizeRenderedHtml(html)
    : sanitizeRenderedMarkdown(highlightCode(html));
}

/**
 * Render a revision's text for the page. `path` is the document's path from
 * its repository's root, which picks the format and which local links
 * resolve against. `imageUrl` gives each local image its address, as
 * `RenderContext` describes.
 */
export function renderRevision(
  content: string,
  path: string,
  imageUrl?: ImageAddress,
): PageRevision {
  const format = formatFor(path);
  const rendered = format.render(content, { path, imageUrl });
  const html = pageHtml(rendered.html, format.name);
  const { text, diagrams } = rendered.rendered;
  const diagramSources = diagrams.map((diagram) => text.slice(diagram.start, diagram.end).trim());
  return { html, content, rendered, format: format.name, diagramSources, imageUrl };
}

/** Render a revision's text for the page, and give only its HTML. */
export function renderRevisionHtml(content: string, path: string, imageUrl?: ImageAddress): string {
  return renderRevision(content, path, imageUrl).html;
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
  // A removed markdown block renders from its own source, so a reference-style
  // image or link in it needs the older revision's definitions to resolve.
  // `markdownRunSource` adds them, and other formats render the run as it is.
  const runSource =
    older.format === markdownFormat.name ? markdownRunSource(older.content) : undefined;
  return {
    diff,
    unitCount: newer.rendered.units.length,
    // Removed blocks come from the older revision, so they show its images.
    removedHtml: diff.removedUnits.map((removed) =>
      removed.context === undefined
        ? renderRevisionHtml(
            runSource ? runSource(removed.span) : removed.source,
            path,
            older.imageUrl,
          )
        : removedInContext(
            removed.context,
            removed.source,
            path,
            older.imageUrl,
            removed.placement?.shared,
          ),
    ),
  };
}

/**
 * The HTML of a run of removed units of an HTML document, rendered inside the
 * start tags of the elements that held it, so a table row parses as a row.
 * `context` holds one start tag per element, outermost first. The first
 * `shared` of them are elements that the newer revision's page already has,
 * so the result starts below them: it holds the run itself when `shared` is
 * all of `context`, and otherwise the copy of the next element with the rest
 * of the chain and the run inside.
 */
function removedInContext(
  context: readonly string[],
  source: string,
  path: string,
  imageUrl: ImageAddress | undefined,
  shared: number = context.length,
): string {
  const template = document.createElement('template');
  template.innerHTML = renderRevisionHtml(context.join('') + source, path, imageUrl);
  // The rendered document sits inside the two elements that stand for its
  // `html` and `body`, and the run inside one element per start tag.
  const whole = shared >= context.length;
  const depth = whole ? 2 + context.length : 3 + shared;
  let element: Element | null = template.content.firstElementChild;
  for (let level = 1; level < depth && element; level++) {
    element = element.firstElementChild;
  }
  if (!element) return '';
  return whole ? element.innerHTML : element.outerHTML;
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
