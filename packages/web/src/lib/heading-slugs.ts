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

/**
 * Generate a URL-friendly slug from heading text, by GitHub's rules.
 * Lowercases the text, keeps Unicode letters, marks, digits, underscores,
 * hyphens and spaces, drops every other character, and turns each space into
 * its own hyphen. Spaces do not collapse, so `A & B` gives `a--b`, as on
 * GitHub, and links written for GitHub find their headings.
 */
export function slugify(text: string): string {
  const slug = text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
    .replace(/ /g, '-');
  return slug || 'heading';
}

/**
 * Generate unique slugs for an array of heading texts.
 * Duplicate slugs get `-1`, `-2`, etc. suffixes.
 */
export function uniqueSlugs(texts: string[]): string[] {
  const used = new Set<string>();
  return texts.map((text) => {
    const slug = slugify(text);
    let unique = slug;
    let counter = 1;
    while (used.has(unique)) {
      unique = `${slug}-${counter++}`;
    }
    used.add(unique);
    return unique;
  });
}

/**
 * Assign unique slug IDs to heading elements in a container.
 * Duplicate slugs get `-1`, `-2`, etc. suffixes.
 */
export function assignHeadingIds(container: HTMLElement): void {
  const headingEls = container.querySelectorAll('h1, h2, h3, h4, h5, h6');
  const texts = Array.from(headingEls).map((el) => el.textContent || '');
  const slugs = uniqueSlugs(texts);
  headingEls.forEach((el, i) => {
    el.id = slugs[i];
  });
}
