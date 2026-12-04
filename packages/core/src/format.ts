/**
 * The interface between a document format and the rest of doc-review. The
 * server and the web client reach the renderer only through it, so a later
 * format, such as HTML or AsciiDoc, adds a plugin and changes nothing else.
 */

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
}

/** One revision rendered for reading. */
export interface RenderedRevision {
  /** Sanitized HTML, with source positions on its blocks. */
  html: string;
  rendered: RenderedText;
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
}
