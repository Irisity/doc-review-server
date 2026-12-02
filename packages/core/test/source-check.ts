import { decodeNamedCharacterReference } from 'decode-named-character-reference';
import type { RenderedText } from '../src/format';

/**
 * Whether the source characters `[start, end)` can render as `char`. This is
 * an independent check of the trace: the same character, a backslash escape
 * of it, a character reference that stands for it, or a line break that
 * inline code shows as a space.
 */
export function rendersAs(source: string, start: number, end: number, char: string): boolean {
  const slice = source.slice(start, end);
  if (slice === char) return true;
  if (slice === '\\' + char) return true;
  if (slice === '\n' && char === ' ') return true;
  const reference = /^&(#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);$/.exec(slice);
  if (!reference) return false;
  const body = reference[1];
  let decoded: string;
  if (body.startsWith('#x') || body.startsWith('#X')) {
    decoded = String.fromCodePoint(parseInt(body.slice(2), 16));
  } else if (body.startsWith('#')) {
    decoded = String.fromCodePoint(parseInt(body.slice(1), 10));
  } else {
    decoded = decodeNamedCharacterReference(body) || '';
  }
  return decoded.includes(char);
}

export interface TraceReport {
  /** Rendered characters that aren't whitespace. */
  visible: number;
  /** Of those, the characters the trace reaches. */
  traced: number;
  /** Traced characters whose source can't render as the character. */
  wrong: { offset: number; char: string; source: string }[];
}

export function checkTrace(source: string, rendered: RenderedText): TraceReport {
  const report: TraceReport = { visible: 0, traced: 0, wrong: [] };
  for (let i = 0; i < rendered.text.length; i++) {
    const char = rendered.text[i];
    const start = rendered.sourceStart[i];
    const end = rendered.sourceEnd[i];
    if (/\S/.test(char)) report.visible++;
    if (start < 0) continue;
    if (/\S/.test(char)) report.traced++;
    if (!rendersAs(source, start, end, char)) {
      report.wrong.push({ offset: i, char, source: source.slice(start, end) });
    }
  }
  return report;
}
