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
}

const ENTITY = /&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{0,31});/y;
const LIST_MARKER = /(?:[-+*]|[0-9]{1,9}[.)]|\[[ xX]\])(?=[ \t\n])/y;
const ASCII_PUNCTUATION = /^[!-/:-@[-`{-~]$/;

function isPrefixChar(c: string): boolean {
  return c === ' ' || c === '\t' || c === '>';
}

/** The text a character reference stands for, or '' when it names nothing. */
function decodeReference(reference: string): string {
  const body = reference.slice(1, -1);
  if (body.startsWith('#')) {
    const hex = body[1] === 'x' || body[1] === 'X';
    return decodeNumericCharacterReference(body.slice(hex ? 2 : 1), hex ? 16 : 10);
  }
  return decodeNamedCharacterReference(body) || '';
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
  while (i < value.length) {
    const v = value[i];
    if (v === '\n') {
      // The renderer drops spaces and tabs at the end of a line.
      let t = j;
      while (t < bound && (source[t] === ' ' || source[t] === '\t')) t++;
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
      if (c === '&') {
        ENTITY.lastIndex = j;
        const reference = ENTITY.exec(source);
        if (reference && j + reference[0].length <= bound) {
          const decoded = decodeReference(reference[0]);
          if (decoded !== '' && value.startsWith(decoded, i)) {
            const end = j + reference[0].length;
            for (let k = 0; k < decoded.length; k++) set(i + k, j, end);
            i += decoded.length;
            j = end;
            continue;
          }
        }
      }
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
