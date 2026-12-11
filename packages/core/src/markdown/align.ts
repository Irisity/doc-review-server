import { characterEntitiesLegacy } from 'character-entities-legacy';
import { decodeNamedCharacterReference } from 'decode-named-character-reference';
import { decodeNumericCharacterReference } from 'micromark-util-decode-numeric-character-reference';

/**
 * Per-character source ranges for rendered text. Index `i` describes rendered
 * character `i`, and -1 marks a character that can't be traced.
 */
export interface Trace {
  start: Int32Array;
  end: Int32Array;
}

export interface AlignOptions {
  /** The source offset where the search for the first character starts. */
  from: number;
  /** The alignment never reads the source at or past this offset. */
  bound: number;
  /**
   * Whether `from` sits at the start of a source line. The first line may
   * then begin with indentation or container markers that the rendered text
   * leaves out, as every later line may.
   */
  lineStart: boolean;
  /**
   * Whether the first line may also begin with list markers, such as `- `,
   * `1. ` or a task's `[x] `. Only text whose own start position was lost
   * needs this.
   */
  listMarkers: boolean;
  /**
   * Whether the rendered text is a literal copy of the source, as in code. A
   * literal copy has no backslash escapes or character references.
   */
  literal: boolean;
  /** Whether a source line break may render as a space, as in inline code. */
  newlineAsSpace: boolean;
  /**
   * Whether the source may hold tags between the characters, as in HTML,
   * where the parser drops a tag it cannot place, such as a `th` outside a
   * table, and joins the text around it into one text node.
   */
  skipTags?: boolean;
}

const ENTITY = /&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{0,31});/y;
/** A numeric reference without its semicolon, which the HTML parser decodes. */
const NUMERIC_WITHOUT_SEMICOLON = /^&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6})/;
/** The name of a reference that may lack its semicolon, for the HTML parser's legacy names. */
const LEGACY_NAME = /^&([A-Za-z][A-Za-z0-9]{0,31})/;
const LEGACY_NAMES: ReadonlySet<string> = new Set(characterEntitiesLegacy);
const LIST_MARKER = /(?:[-+*]|[0-9]{1,9}[.)]|\[[ xX]\])(?=[ \t\n])/y;
const ASCII_PUNCTUATION = /^[!-/:-@[-`{-~]$/;

function isPrefixChar(c: string): boolean {
  return c === ' ' || c === '\t' || c === '>';
}

/**
 * The characters that the HTML standard's numeric character reference end
 * state gives for the code points 0x80 to 0x9F. The code points missing here
 * stay as they are.
 */
const HTML_C1_REPLACEMENTS: ReadonlyMap<number, string> = new Map([
  [0x80, '\u20AC'],
  [0x82, '\u201A'],
  [0x83, '\u0192'],
  [0x84, '\u201E'],
  [0x85, '\u2026'],
  [0x86, '\u2020'],
  [0x87, '\u2021'],
  [0x88, '\u02C6'],
  [0x89, '\u2030'],
  [0x8a, '\u0160'],
  [0x8b, '\u2039'],
  [0x8c, '\u0152'],
  [0x8e, '\u017D'],
  [0x91, '\u2018'],
  [0x92, '\u2019'],
  [0x93, '\u201C'],
  [0x94, '\u201D'],
  [0x95, '\u2022'],
  [0x96, '\u2013'],
  [0x97, '\u2014'],
  [0x98, '\u02DC'],
  [0x99, '\u2122'],
  [0x9a, '\u0161'],
  [0x9b, '\u203A'],
  [0x9c, '\u0153'],
  [0x9e, '\u017E'],
  [0x9f, '\u0178'],
]);

/**
 * The text a numeric reference stands for in an HTML document, as the HTML
 * standard's numeric character reference end state gives it. Micromark's
 * decoder, which the markdown path uses, differs on the C1 control code points.
 */
function decodeHtmlNumericReference(digits: string, radix: 10 | 16): string {
  const code = Number.parseInt(digits, radix);
  if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '\uFFFD';
  return HTML_C1_REPLACEMENTS.get(code) ?? String.fromCodePoint(code);
}

/**
 * The text a character reference stands for, or '' when it names nothing. With
 * `html` set, a numeric reference decodes as the HTML parser decodes it.
 */
function decodeReference(reference: string, html: boolean): string {
  const body = reference.slice(1, -1);
  if (body.startsWith('#')) {
    const hex = body[1] === 'x' || body[1] === 'X';
    const digits = body.slice(hex ? 2 : 1);
    return html
      ? decodeHtmlNumericReference(digits, hex ? 16 : 10)
      : decodeNumericCharacterReference(digits, hex ? 16 : 10);
  }
  return decodeNamedCharacterReference(body) || '';
}

/** A character reference in the source, with the text it stands for. */
interface Reference {
  decoded: string;
  /** How many source characters the reference takes. */
  length: number;
}

/**
 * The character reference that starts at `at` in `source`, or null when none
 * does. The alignment never reads at or past `bound`. With `html` set, the
 * reference may lack its semicolon, as the HTML parser reads it: a numeric
 * reference without one, and a named reference without one when the name is
 * in the legacy list, taking the longest such name that matches.
 */
function referenceAt(source: string, at: number, bound: number, html: boolean): Reference | null {
  ENTITY.lastIndex = at;
  const reference = ENTITY.exec(source);
  if (reference && at + reference[0].length <= bound) {
    const decoded = decodeReference(reference[0], html);
    if (decoded !== '') return { decoded, length: reference[0].length };
  }
  if (!html) return null;
  const rest = source.slice(at, Math.min(bound, at + 40));
  const numeric = NUMERIC_WITHOUT_SEMICOLON.exec(rest);
  if (numeric) {
    const decoded = decodeReference(`${numeric[0]};`, html);
    return decoded === '' ? null : { decoded, length: numeric[0].length };
  }
  const name = LEGACY_NAME.exec(rest)?.[1];
  if (!name) return null;
  for (let length = name.length; length >= 2; length--) {
    const candidate = name.slice(0, length);
    if (!LEGACY_NAMES.has(candidate)) continue;
    const decoded = decodeNamedCharacterReference(candidate);
    if (decoded) return { decoded, length: length + 1 };
  }
  return null;
}

/**
 * The offsets where a source line's content may start, given that the line
 * starts at `j`. The first is `j` itself, and each later one skips one more
 * character of indentation or container markers.
 */
function lineStarts(source: string, j: number, bound: number, listMarkers: boolean): number[] {
  const starts = [j];
  let k = j;
  while (k < bound) {
    if (isPrefixChar(source[k])) {
      k++;
    } else if (listMarkers) {
      LIST_MARKER.lastIndex = k;
      const marker = LIST_MARKER.exec(source);
      if (!marker) break;
      k += marker[0].length;
    } else {
      break;
    }
    starts.push(k);
  }
  return starts.filter((offset) => offset <= bound);
}

interface LineEnd {
  /**
   * The rendered index after the line, or the index of the first character
   * that didn't match.
   */
  i: number;
  /** The source offset after the line. */
  j: number;
  /** Whether the line ended with a line break that both sides share. */
  newline: boolean;
  /** Whether a character didn't match. */
  failed: boolean;
}

/**
 * Match rendered characters from `i` against the source from `j`, up to and
 * including the next rendered line break, and record each match in `trace`.
 * When a character doesn't match, the entries before it hold its matches,
 * and the entries from it onward may hold stale values that the caller must
 * overwrite or clear.
 */
function matchLine(
  source: string,
  value: string,
  i: number,
  j: number,
  options: AlignOptions,
  trace: Trace,
  base: number,
): LineEnd {
  const { bound } = options;
  const failed = { i, j, newline: false, failed: true };
  const set = (index: number, start: number, end: number) => {
    trace.start[base + index] = start;
    trace.end[base + index] = end;
  };
  /** The offset after the tag that starts at `at`, or -1 when none starts there. */
  const tagEnd = (at: number): number => {
    if (!options.skipTags || source[at] !== '<' || !/[a-zA-Z/!]/.test(source[at + 1] ?? '')) {
      return -1;
    }
    const close = source.indexOf('>', at);
    return close === -1 || close >= bound ? -1 : close + 1;
  };
  /** Trace the character reference at `j`, when it stands for the text at `i`. */
  const matchReference = (): boolean => {
    const reference = referenceAt(source, j, bound, options.skipTags === true);
    if (!reference || !value.startsWith(reference.decoded, i)) return false;
    const end = j + reference.length;
    for (let k = 0; k < reference.decoded.length; k++) set(i + k, j, end);
    i += reference.decoded.length;
    j = end;
    return true;
  };
  while (i < value.length) {
    const v = value[i];
    // In HTML, a reference may stand for a line break, so it comes first.
    if (
      options.skipTags &&
      !options.literal &&
      j < bound &&
      source[j] === '&' &&
      matchReference()
    ) {
      continue;
    }
    if (v === '\n') {
      // The renderer drops spaces and tabs at the end of a line.
      let t = j;
      while (t < bound && (source[t] === ' ' || source[t] === '\t')) t++;
      const skipped = tagEnd(t);
      if (skipped !== -1 && source[t] !== '\n') {
        j = skipped;
        continue;
      }
      if (t >= bound || source[t] !== '\n') return { ...failed, i };
      set(i, t, t + 1);
      return { i: i + 1, j: t + 1, newline: true, failed: false };
    }
    if (j >= bound) return { ...failed, i };
    const c = source[j];
    if (!options.literal) {
      if (c === '\\' && j + 1 < bound && source[j + 1] === v && ASCII_PUNCTUATION.test(v)) {
        set(i, j, j + 2);
        i++;
        j += 2;
        continue;
      }
      if (c === '&' && matchReference()) continue;
    }
    if (c === v) {
      set(i, j, j + 1);
      i++;
      j++;
      continue;
    }
    if (options.newlineAsSpace && v === ' ' && c === '\n') {
      set(i, j, j + 1);
      i++;
      j++;
      while (j < bound && isPrefixChar(source[j])) j++;
      continue;
    }
    const skipped = tagEnd(j);
    if (skipped !== -1) {
      j = skipped;
      continue;
    }
    return { ...failed, i };
  }
  return { i, j, newline: false, failed: false };
}

/**
 * Trace each character of `value` to the source, and write the result into
 * `trace` from index `base`.
 *
 * Characters match one for one, except where the renderer changes the text:
 * - At the start of a line, the source may hold indentation and the `>`
 *   markers of block quotes, which the rendered text leaves out.
 * - At the end of a line, the source may hold spaces that the renderer drops.
 * - Outside literal text, a backslash escape or a character reference in the
 *   source renders as the character it stands for.
 *
 * The trace stops at the first character that doesn't match, and that
 * character and every later one stay untraced. When the line had to be found
 * by skipping indentation or markers, its earlier characters stay untraced
 * too, because a partial match could come from the wrong starting point.
 *
 * Assumptions:
 * - Every entry from `base` to `base + value.length` holds -1 on entry.
 * - `from` is where the text starts, or the start of the line it starts on
 *   when `lineStart` is set. A wrong start can only leave text untraced, as
 *   long as the characters there don't happen to match.
 */
export function align(
  source: string,
  value: string,
  options: AlignOptions,
  trace: Trace,
  base: number,
): void {
  let i = 0;
  let j = options.from;
  let lineStart = options.lineStart;
  let listMarkers = options.listMarkers;
  while (i < value.length) {
    let end: LineEnd | undefined;
    if (lineStart) {
      for (const k of lineStarts(source, j, options.bound, listMarkers)) {
        end = matchLine(source, value, i, k, options, trace, base);
        if (!end.failed) break;
      }
      if (end?.failed) end = { ...end, i };
    } else {
      end = matchLine(source, value, i, j, options, trace, base);
    }
    if (!end || end.failed) {
      const untraced = end ? end.i : i;
      trace.start.fill(-1, base + untraced, base + value.length);
      trace.end.fill(-1, base + untraced, base + value.length);
      return;
    }
    i = end.i;
    j = end.j;
    lineStart = end.newline;
    listMarkers = false;
  }
}
