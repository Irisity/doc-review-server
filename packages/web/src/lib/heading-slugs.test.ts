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

import { describe, it, expect } from 'vitest';
import { slugify, uniqueSlugs } from './heading-slugs';

describe('slugify', () => {
  it('converts text to lowercase hyphenated slug', () => {
    expect(slugify('Hello World')).toBe('hello-world');
  });

  it('strips special characters', () => {
    expect(slugify("What's New?")).toBe('whats-new');
  });

  it('turns each space into its own hyphen', () => {
    expect(slugify('Hello   World')).toBe('hello---world');
  });

  it('keeps the hyphens of spaces around a dropped character', () => {
    expect(slugify('Observability / metrics')).toBe('observability--metrics');
    expect(slugify('A & B')).toBe('a--b');
  });

  it('keeps non-ASCII letters', () => {
    expect(slugify('Åtgärder')).toBe('åtgärder');
  });

  it('trims whitespace', () => {
    expect(slugify('  Hello  ')).toBe('hello');
  });

  it('preserves hyphens', () => {
    expect(slugify('pre-existing')).toBe('pre-existing');
  });

  it('preserves underscores', () => {
    expect(slugify('my_variable')).toBe('my_variable');
  });

  it('handles numbers', () => {
    expect(slugify('Section 1.2')).toBe('section-12');
  });

  it('falls back to "heading" for empty text', () => {
    expect(slugify('')).toBe('heading');
    expect(slugify('   ')).toBe('heading');
  });

  it('falls back to "heading" when all chars are stripped', () => {
    expect(slugify('!@#$%')).toBe('heading');
  });

  it('drops tabs and newlines inside the text', () => {
    expect(slugify('Hello\tWorld\nFoo')).toBe('helloworldfoo');
  });
});

describe('uniqueSlugs', () => {
  it('returns unique slugs for distinct headings', () => {
    expect(uniqueSlugs(['Introduction', 'Background', 'Conclusion'])).toEqual([
      'introduction',
      'background',
      'conclusion',
    ]);
  });

  it('appends -1, -2 for duplicate headings', () => {
    expect(uniqueSlugs(['Overview', 'Overview', 'Overview'])).toEqual([
      'overview',
      'overview-1',
      'overview-2',
    ]);
  });

  it('handles mixed duplicates', () => {
    expect(uniqueSlugs(['Title', 'Sub', 'Detail', 'Sub'])).toEqual([
      'title',
      'sub',
      'detail',
      'sub-1',
    ]);
  });

  it('handles empty heading text', () => {
    expect(uniqueSlugs(['', ''])).toEqual(['heading', 'heading-1']);
  });

  it('handles headings that become identical after slugification', () => {
    // "Hello World!" and "Hello World?" both slugify to "hello-world"
    expect(uniqueSlugs(['Hello World!', 'Hello World?'])).toEqual(['hello-world', 'hello-world-1']);
  });

  it('returns empty array for no headings', () => {
    expect(uniqueSlugs([])).toEqual([]);
  });
});
