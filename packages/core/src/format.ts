/**
 * The interface between a document format and the rest of doc-review. The
 * server and the web client reach the renderer only through it, and
 * `formatFor` picks a document's plugin from its path. A later format, such
 * as AsciiDoc, adds a plugin and changes nothing else.
 */

import type { ImageAddress } from './images';

/**
 * The text a reader sees in a rendered revision, with the source characters
 * each rendered character came from.
 *
 * Anchors refer to offsets in `text`. The server and the browser compute the
 * same `text`, except inside content that only the browser can draw, such as
 * Mermaid diagrams.
 */
export interface RenderedText {
  text: string;
  /**
   * For each character of `text`, the offset in the source where the
   * characters it came from start, or -1 when it can't be traced.
   */
  sourceStart: Int32Array;
  /**
   * For each character of `text`, the offset just past the characters it came
   * from, or -1 when it can't be traced. Most characters come from one source
   * character. A character from an HTML entity or a backslash escape comes
   * from the whole entity or escape.
   */
  sourceEnd: Int32Array;
  /**
   * The blocks that carry their source span in the rendered HTML, in source
   * order, with a parent before the blocks it holds. Text that can't be traced
   * takes its lines from the innermost block that holds it.
   */
  blocks: TracedBlock[];
  /**
   * The blocks that only the browser can draw, such as Mermaid diagrams, in
   * source order. Inside them the browser's text differs from `text`, which
   * holds their code.
   */
  diagrams: TracedBlock[];
}

/** A block of a rendered revision, with where it sits in the source and in the rendered text. */
export interface TracedBlock {
  /** The whole block in the source, such as a diagram's fenced block with its fences. */
  span: SourceSpan;
  /** Where the block's text starts in the rendered text. */
  start: number;
  /** Where the block's text ends in the rendered text, exclusive. */
  end: number;
}

/** A half-open range `[start, end)` of offsets in a revision's source. */
export interface SourceSpan {
  start: number;
  end: number;
}

/** A range of source lines, numbered from 1, with both ends included. */
export interface LineRange {
  start: number;
  end: number;
}

/** What a format may use about the document while it renders a revision. */
export interface RenderContext {
  /**
   * The document's path from its repository's root, such as `docs/design.md`.
   * Links in the document resolve against it. The path changes only
   * attributes of the HTML, never the rendered text.
   */
  path?: string;
  /**
   * The address the page loads an image from, given the image's `src` as the
   * document writes it. An image it gives no address keeps its `src` as
   * written, and rendering without it leaves every `src` as written. The
   * address changes only the HTML, never the rendered text. The page keeps
   * the fragment of the `src`, so an SVG view still applies.
   */
  imageUrl?: ImageAddress;
}

/**
 * One block that the diff between two revisions compares as a whole, such as
 * a paragraph, a list or a code block. A markdown revision's units are the
 * top-level blocks of its HTML, one per top-level element. An HTML revision's
 * units are its innermost blocks, which the page finds by the
 * `data-diff-unit` attribute. Either way the units are in order and never
 * overlap.
 */
export interface DiffUnit {
  /**
   * What sort of block the unit is, such as `p`, `ul`, `h2` or `table:3` for
   * a table of three columns. The diff marks words only between units of the
   * same kinds, and shows any other change as a removed and an added block.
   */
  kind: string;
  /**
   * How the diff compares the unit's text with its earlier version:
   * - `words` marks the words that changed, as for a paragraph;
   * - `lines` marks the lines that changed, as for a code block;
   * - `whole` marks only the whole block, as for a diagram that only the
   *   browser can draw.
   */
  compare: 'words' | 'lines' | 'whole';
  /** The whole block in the source. */
  span: SourceSpan;
  /** Where the block's text starts in the rendered text. */
  start: number;
  /** Where the block's text ends in the rendered text, exclusive. */
  end: number;
  /**
   * The start tags of the elements that hold the unit, one per element and
   * outermost first, for a format whose units sit inside other elements,
   * such as a table row in an HTML document. A removed unit renders inside
   * them, so it parses as it did in its revision. A markdown unit has none.
   */
  context?: string[];
  /**
   * The position, in document order, of the element that holds the unit,
   * for a format that gives a unit a `context`. Units with the same `parent`
   * sit in the same element, such as the rows of one table.
   */
  parent?: number;
}

/** One revision rendered for reading. */
export interface RenderedRevision {
  /** Sanitized HTML, with source positions on its blocks. */
  html: string;
  rendered: RenderedText;
  /** The blocks of `html`, in order, which the diff between revisions compares. */
  units: DiffUnit[];
  /**
   * The document's CSS, which the page rewrites with `scopeCss` before it
   * applies it. A format without CSS of its own, such as markdown, gives an
   * empty string.
   */
  css: string;
  /** The addresses of the Google Fonts stylesheets that the document links, in order. */
  fonts: string[];
  /**
   * The `src` of every image that names a local file, as the document writes
   * it, in source order and each once. The tool uploads the files they name,
   * and `imageUrl` maps them.
   */
  images: string[];
}

export interface FormatPlugin {
  /** The format's name, such as `markdown`. */
  readonly name: string;
  /**
   * Convert a revision's text into the form the server stores. Source spans
   * and line numbers refer to the converted text.
   */
  normalize(source: string): string;
  /**
   * Render a revision. The source must already be normalized. Rendering text
   * that `normalize` would change gives rendered text that the browser can't
   * reproduce.
   */
  render(source: string, context?: RenderContext): RenderedRevision;
  /**
   * The source span that rendered text `[start, end)` came from, or null when
   * the range is empty or either end can't be traced.
   */
  sourceSpan(rendered: RenderedText, start: number, end: number): SourceSpan | null;
  /** The source lines that a non-empty source span covers. */
  sourceLines(source: string, span: SourceSpan): LineRange;
  /**
   * The ways a reader could see a quote that an agent copied from the source,
   * such as `bold` for the markdown `**bold**`. The quote may also appear as
   * it is, so callers try it first. Readings never repeat, and any may be blank.
   */
  readQuote(quote: string): string[];
}
