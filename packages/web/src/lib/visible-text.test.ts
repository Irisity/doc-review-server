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

// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';
import {
  collectVisibleTextNodes,
  DIFF_REMOVED_ATTRIBUTE,
  getVisibleTextContent,
  getVisibleTextOffset,
} from './visible-text';

describe('visible-text helpers', () => {
  it('ignores hidden text containers such as svg defs and style tags', () => {
    document.body.innerHTML = `
      <div id="root">
        Intro
        <style>.x { color: red; }</style>
        <svg>
          <defs>marker text</defs>
          <desc>diagram description</desc>
          <text>Visible label</text>
        </svg>
        <script>console.log('ignore me')</script>
        <span>Outro</span>
      </div>
    `;

    const root = document.getElementById('root')!;
    expect(getVisibleTextContent(root).replace(/\s+/g, ' ').trim()).toBe(
      'Intro Visible label Outro',
    );
  });

  it('skips removed text of a diff, which is not part of the revision', () => {
    document.body.innerHTML = `<div id="root"><p>Alpha <del ${DIFF_REMOVED_ATTRIBUTE}="">old </del>Beta</p><div ${DIFF_REMOVED_ATTRIBUTE}="block"><p>Gone</p></div></div>`;

    const root = document.getElementById('root')!;
    expect(getVisibleTextContent(root)).toBe('Alpha Beta');
  });

  it('collects only visible text nodes', () => {
    document.body.innerHTML = `
      <div id="root">
        <span>Alpha</span>
        <svg><metadata>hidden</metadata><text>Beta</text></svg>
        <template>Gamma</template>
        <span>Delta</span>
      </div>
    `;

    const root = document.getElementById('root')!;
    expect(
      collectVisibleTextNodes(root)
        .map((node) => node.textContent?.trim())
        .filter(Boolean),
    ).toEqual(['Alpha', 'Beta', 'Delta']);
  });

  it('computes offsets without counting hidden svg text', () => {
    document.body.innerHTML =
      '<div id="root"><span id="before">Alpha </span><svg><defs>hidden marker</defs><text>Beta</text></svg><span id="after"> Gamma</span></div>';

    const root = document.getElementById('root')!;
    const betaNode = root.querySelector('svg text')!.firstChild!;
    const gammaNode = document.getElementById('after')!.firstChild!;

    expect(getVisibleTextOffset(root, betaNode, 2)).toBe('Alpha '.length + 2);
    expect(getVisibleTextOffset(root, gammaNode, 1)).toBe('Alpha Beta'.length + 1);
  });

  it('resolves Element targetNode with offset pointing to a child index', () => {
    document.body.innerHTML =
      '<div id="root"><span id="parent"><em>Hello</em><strong> World</strong></span></div>';

    const root = document.getElementById('root')!;
    const parent = document.getElementById('parent')!;

    // offset=1 means the 2nd child node (<strong> World</strong>)
    // Should resolve to the text node inside <strong> at offset 0
    expect(getVisibleTextOffset(root, parent, 1)).toBe('Hello'.length);
  });

  it('resolves Element targetNode when offset === childNodes.length (after last child)', () => {
    // Use a parent whose children are bare text nodes so the "after last child"
    // path resolves without needing to descend through wrapper elements.
    document.body.innerHTML = '<div id="root"><span id="parent">Hello World</span></div>';

    const root = document.getElementById('root')!;
    const parent = document.getElementById('parent')!;

    // parent has 1 child text node "Hello World"; offset 1 === childNodes.length
    // means "after last child" — should return end of the text node (length 11)
    expect(getVisibleTextOffset(root, parent, parent.childNodes.length)).toBe('Hello World'.length);
  });
});

describe('getVisibleTextOffset with a textless target', () => {
  it('reports the position of the next text, not the end of the container', () => {
    // A rule or an image holds no text, so the walker never yields it. Falling
    // through returned the container's total length, which put a selection that
    // starts at the top of the document at its very end.
    document.body.innerHTML = '<div id="root"><hr><p>Alpha beta gamma.</p></div>';
    const root = document.getElementById('root')!;
    expect(getVisibleTextOffset(root, root, 0)).toBe(0);
  });

  it('still reports the end when the target follows all of the text', () => {
    document.body.innerHTML = '<div id="root"><p>Alpha beta gamma.</p><hr></div>';
    const root = document.getElementById('root')!;
    expect(getVisibleTextOffset(root, root, 1)).toBe('Alpha beta gamma.'.length);
  });
});
