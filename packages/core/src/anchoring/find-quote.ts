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

import { quoteReadings } from './readings';

/** A range `[start, end)` of offsets in a rendered text. */
export interface TextRange {
  start: number;
  end: number;
}

/**
 * How a quote matched:
 *
 * - `exact`: the quote's characters, as they are.
 * - `whitespace`: the quote's words, with any run of whitespace between them.
 * - `formatting`: the quote read in the revision's format, such as the
 *   markdown `**bold**` read as `bold`, exactly or with any whitespace.
 */
export type MatchTier = 'exact' | 'whitespace' | 'formatting';

export interface QuoteMatch extends TextRange {
  tier: MatchTier;
}

/** What helps choose between several matches of a quote. */
export interface QuoteContext {
  /** Up to about 40 characters of text right before the quote. */
  prefix?: string;
  /** Up to about 40 characters of text right after the quote. */
  suffix?: string;
  /** Where the quote was last seen. It breaks ties between equally good matches. */
  hint?: number;
  /**
   * Ranges of the text the quote must not match in, such as the code of
   * diagrams, which a reader never sees as text.
   */
  exclude?: readonly TextRange[];
  /**
   * Ranges a match must overlap, such as the text a revision changed. Without
   * it, a match may lie anywhere.
   */
  within?: readonly TextRange[];
  /**
   * Which ends of a match must fall on a word boundary, so that a quote such
   * as `HTTP API` doesn't match inside `HTTP APIs`. An end that is a word
   * character must not touch another word character in the text.
   */
  bounded?: { start: boolean; end: boolean };
  /**
   * The readings of a quote that may hold the source's formatting, from the
   * revision's format. Without it, the quote reads as markdown.
   */
  readQuote?: (quote: string) => string[];
}

/**
 * The most matches any tier weighs. A quote of one common word could
 * otherwise make each tier score every occurrence in a long document. When a
 * tier finds more, the cap keeps the matches nearest the hint, or the first
 * ones when there is no hint.
 */
const MAX_MATCHES = 1000;

/**
 * Find `quote` in `text`, trying the tiers in order: exact, then whitespace,
 * then formatting. Within a tier, the match whose surroundings agree with the
 * context on the most characters wins, and the hint breaks ties. A match that
 * overlaps an excluded range doesn't count.
 *
 * Returns null when no tier finds the quote, or when the quote is blank.
 */
export function findQuote(
  text: string,
  quote: string,
  context: QuoteContext = {},
): QuoteMatch | null {
  if (quote.trim() === '') return null;
  const exact = best(text, capMatches(allOccurrences(text, quote), context), context);
  if (exact) return { ...exact, tier: 'exact' };
  const whitespace = best(text, capMatches(flexibleMatches(text, quote), context), context);
  if (whitespace) return { ...whitespace, tier: 'whitespace' };
  for (const reading of (context.readQuote ?? quoteReadings)(quote)) {
    if (reading === quote || reading.trim() === '') continue;
    const formatted =
      best(text, capMatches(allOccurrences(text, reading), context), context) ??
      best(text, capMatches(flexibleMatches(text, reading), context), context);
    if (formatted) return { ...formatted, tier: 'formatting' };
  }
  return null;
}

/**
 * How many characters around `range` agree with the context: counted outward
 * from the range's start against the prefix's end, and from its end against
 * the suffix's start, each up to the first difference.
 */
export function contextScore(text: string, range: TextRange, context: QuoteContext): number {
  let score = 0;
  const { prefix, suffix } = context;
  if (prefix) {
    for (let j = 1; j <= prefix.length && range.start - j >= 0; j++) {
      if (text[range.start - j] !== prefix[prefix.length - j]) break;
      score++;
    }
  }
  if (suffix) {
    for (let j = 0; j < suffix.length && range.end + j < text.length; j++) {
      if (text[range.end + j] !== suffix[j]) break;
      score++;
    }
  }
  return score;
}

/** The candidate with the best context score, with ties going to the one nearest the hint. */
function best(text: string, candidates: TextRange[], context: QuoteContext): TextRange | null {
  let bestRange: TextRange | null = null;
  let bestScore = -1;
  let bestDistance = Infinity;
  for (const range of candidates) {
    if (context.exclude?.some((x) => overlaps(range, x))) continue;
    if (context.within && !context.within.some((x) => overlaps(range, x))) continue;
    if (context.bounded && !onBoundaries(text, range, context.bounded)) continue;
    const score = contextScore(text, range, context);
    const distance = context.hint === undefined ? 0 : Math.abs(range.start - context.hint);
    if (score > bestScore || (score === bestScore && distance < bestDistance)) {
      bestRange = range;
      bestScore = score;
      bestDistance = distance;
    }
  }
  return bestRange;
}

function overlaps(a: TextRange, b: TextRange): boolean {
  return a.start < b.end && a.end > b.start;
}

const WORD = /[\p{L}\p{N}_]/u;

/**
 * Whether the required ends of `range` fall on word boundaries. An end that is
 * not a word character is always on one.
 */
function onBoundaries(
  text: string,
  range: TextRange,
  bounded: { start: boolean; end: boolean },
): boolean {
  if (bounded.start && joinsWord(text[range.start - 1], text[range.start])) return false;
  if (bounded.end && joinsWord(text[range.end - 1], text[range.end])) return false;
  return true;
}

/** Whether two adjacent characters are both word characters, so no word boundary lies between. */
export function joinsWord(a: string | undefined, b: string | undefined): boolean {
  return a !== undefined && b !== undefined && WORD.test(a) && WORD.test(b);
}

/**
 * At most `MAX_MATCHES` of `matches`, which must be in text order. With a
 * hint, this keeps the run of `MAX_MATCHES` matches whose farthest member lies
 * nearest the hint. Without one, it keeps the first `MAX_MATCHES`.
 */
function capMatches(matches: TextRange[], context: QuoteContext): TextRange[] {
  if (matches.length <= MAX_MATCHES) return matches;
  const { hint } = context;
  let first = 0;
  if (hint !== undefined) {
    let nearest = Infinity;
    for (let w = 0; w + MAX_MATCHES <= matches.length; w++) {
      const farthest = Math.max(
        Math.abs(matches[w].start - hint),
        Math.abs(matches[w + MAX_MATCHES - 1].start - hint),
      );
      if (farthest < nearest) {
        nearest = farthest;
        first = w;
      }
    }
  }
  return matches.slice(first, first + MAX_MATCHES);
}

/** Every occurrence of `needle` in `haystack`, in text order. */
function allOccurrences(haystack: string, needle: string): TextRange[] {
  const out: TextRange[] = [];
  for (let at = haystack.indexOf(needle); at !== -1; ) {
    out.push({ start: at, end: at + needle.length });
    at = haystack.indexOf(needle, at + 1);
  }
  return out;
}

/** Every match of `needle` with flexible whitespace, in text order. */
function flexibleMatches(haystack: string, needle: string): TextRange[] {
  const out: TextRange[] = [];
  for (let from = 0; ; ) {
    const match = flexibleSearch(haystack, needle, from);
    if (!match) break;
    out.push(match);
    from = match.start + 1;
  }
  return out;
}

/**
 * Search for `needle` in `haystack` with flexible whitespace matching.
 * Whitespace runs in the needle can match zero or more whitespace chars in the haystack,
 * handling cross-element selections where sel.toString() adds newlines that aren't in text nodes.
 */
function flexibleSearch(haystack: string, needle: string, startFrom: number = 0): TextRange | null {
  const parts = needle.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return null;
  if (parts.length === 1) {
    const idx = haystack.indexOf(parts[0], startFrom);
    return idx === -1 ? null : { start: idx, end: idx + parts[0].length };
  }

  let searchFrom = startFrom;
  while (searchFrom < haystack.length) {
    const firstIdx = haystack.indexOf(parts[0], searchFrom);
    if (firstIdx === -1) return null;

    let pos = firstIdx + parts[0].length;
    let matched = true;
    for (let i = 1; i < parts.length; i++) {
      // Skip optional whitespace between segments
      while (pos < haystack.length && /\s/.test(haystack[pos])) pos++;
      if (haystack.startsWith(parts[i], pos)) {
        pos += parts[i].length;
      } else {
        matched = false;
        break;
      }
    }
    if (matched) return { start: firstIdx, end: pos };
    searchFrom = firstIdx + 1;
  }
  return null;
}
