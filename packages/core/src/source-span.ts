import type { LineRange, RenderedText, SourceSpan } from './format';

/**
 * The source span that rendered text `[start, end)` came from, or null when
 * the range is empty, falls outside the text, or either end can't be traced.
 * Untraced characters inside the range, such as line breaks the renderer
 * adds between blocks, don't prevent a span.
 */
export function sourceSpan(rendered: RenderedText, start: number, end: number): SourceSpan | null {
  if (start < 0 || end > rendered.text.length || start >= end) return null;
  const spanStart = rendered.sourceStart[start];
  const spanEnd = rendered.sourceEnd[end - 1];
  if (spanStart < 0 || spanEnd < 0 || spanEnd <= spanStart) return null;
  return { start: spanStart, end: spanEnd };
}

/**
 * The source lines that `span` covers, numbered from 1.
 *
 * `span` must be non-empty and lie inside `source`.
 */
export function sourceLines(source: string, span: SourceSpan): LineRange {
  return { start: lineOf(source, span.start), end: lineOf(source, span.end - 1) };
}

/** The line, numbered from 1, that holds the character at `offset`. */
function lineOf(source: string, offset: number): number {
  let line = 1;
  for (let i = source.indexOf('\n'); i !== -1 && i < offset; i = source.indexOf('\n', i + 1)) {
    line++;
  }
  return line;
}
