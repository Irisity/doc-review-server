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
 * One pass over painted highlights: map each comment id to the top of its
 * topmost highlight, measured from the top of `scope`. Highlights carry their
 * comment ids, comma-separated, in `data-comment-ids`. `scope` must scroll
 * together with them, so no scrollTop term is needed.
 */
export function measureAnchorTopsWithin(scope: HTMLElement): Map<string, number> {
  const scopeRect = scope.getBoundingClientRect();
  const tops = new Map<string, number>();
  for (const el of scope.querySelectorAll<HTMLElement>('[data-comment-ids]')) {
    const ids = el.dataset.commentIds?.split(',') ?? [];
    const top = el.getBoundingClientRect().top - scopeRect.top;
    for (const id of ids) {
      const existing = tops.get(id);
      if (existing === undefined || top < existing) tops.set(id, top);
    }
  }
  return tops;
}
