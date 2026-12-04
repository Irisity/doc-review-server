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

import { describe, expect, it } from 'vitest';
import { measureAnchorTopsWithin } from './anchor-measure';

describe('measureAnchorTopsWithin', () => {
  it('measures marks relative to the scope element without scrollTop', () => {
    const scope = document.createElement('div');
    const mark = document.createElement('span');
    mark.dataset.commentIds = 'c1';
    scope.appendChild(mark);
    document.body.appendChild(scope);
    scope.getBoundingClientRect = () => ({ top: 100 }) as DOMRect;
    mark.getBoundingClientRect = () => ({ top: 340 }) as DOMRect;
    expect(measureAnchorTopsWithin(scope).get('c1')).toBe(240);
    scope.remove();
  });
});
