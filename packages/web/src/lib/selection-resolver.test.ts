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

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { markDiagram } from './diagrams';
import { resolveSelection } from './selection-resolver';

beforeEach(() => {
  document.body.innerHTML = '';
});

function mockSelection(
  opts: {
    collapsed?: boolean;
    text?: string;
    range?: Range;
  } | null,
) {
  const sel = opts
    ? {
        isCollapsed: opts.collapsed ?? false,
        toString: () => opts.text ?? '',
        getRangeAt: () => opts.range!,
        rangeCount: opts.range ? 1 : 0,
      }
    : null;
  vi.spyOn(window, 'getSelection').mockReturnValue(sel as unknown as Selection);
}

describe('resolveSelection', () => {
  it('returns null when no selection', () => {
    mockSelection(null);
    const container = document.createElement('div');
    expect(resolveSelection(container)).toBeNull();
  });

  it('returns null when selection is collapsed', () => {
    mockSelection({ collapsed: true, text: '' });
    const container = document.createElement('div');
    expect(resolveSelection(container)).toBeNull();
  });

  it('returns null when text is less than 2 chars', () => {
    document.body.innerHTML = '<div id="root">A</div>';
    const container = document.getElementById('root')!;
    const textNode = container.firstChild!;

    const range = document.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, 1);

    mockSelection({ text: 'A', range });
    expect(resolveSelection(container)).toBeNull();
  });

  it('returns null when the selection takes in removed text of a diff', () => {
    document.body.innerHTML =
      '<div id="root"><p>Alpha <del data-diff-removed="">old </del>beta gamma.</p></div>';
    const container = document.getElementById('root')!;
    const paragraph = container.querySelector('p')!;
    const range = document.createRange();
    range.setStart(paragraph.firstChild!, 0);
    range.setEnd(paragraph.lastChild!, 4);
    mockSelection({ text: 'Alpha old beta', range });

    expect(resolveSelection(container)).toBeNull();
  });

  it('resolves a selection beside removed text of a diff', () => {
    document.body.innerHTML =
      '<div id="root"><p>Alpha <del data-diff-removed="">old </del>beta gamma.</p></div>';
    const container = document.getElementById('root')!;
    const after = container.querySelector('p')!.lastChild!;
    const range = document.createRange();
    range.setStart(after, 0);
    range.setEnd(after, 10);
    mockSelection({ text: 'beta gamma', range });

    expect(resolveSelection(container)).toMatchObject({ text: 'beta gamma', offset: 6 });
  });

  it('clamps the start to real text when the first block has none', () => {
    // getVisibleTextOffset walks text nodes and returns the container's total
    // length when it never meets the node it was given, so clamping to
    // (container, 0) in front of a childless first block reported the END of
    // the document as the selection's offset.
    document.body.innerHTML =
      '<div id="page"><div id="root"><hr><p>Alpha beta gamma.</p></div><div id="after">tail</div></div>';
    const container = document.getElementById('root')!;
    const para = container.querySelector('p')!.firstChild!;
    const outside = document.getElementById('after')!.firstChild!;

    const range = document.createRange();
    range.setStartBefore(container.firstChild!);
    range.setEnd(outside, 4);

    mockSelection({ text: 'Alpha beta gamma.tail', range });

    const result = resolveSelection(container);
    expect(result).not.toBeNull();
    expect(result!.offset).toBe(0);
    expect(para.textContent).toContain('Alpha');
  });

  it('keeps the blank line between blocks that Selection.toString reports', () => {
    // Range.toString() collapses a block boundary to a single newline while
    // Selection.toString() reports the blank line. That string is the comment's
    // stored anchor and the text/plain clipboard flavour, and in markdown one
    // newline is a soft break: two paragraphs would paste back as one.
    document.body.innerHTML = '<div id="root"><p>Para one text.</p><p>Para two text.</p></div>';
    const container = document.getElementById('root')!;
    const first = container.firstChild!.firstChild!;
    const second = container.lastChild!.firstChild!;

    const range = document.createRange();
    range.setStart(first, 0);
    range.setEnd(second, second.textContent!.length);

    mockSelection({ text: 'Para one text.\n\nPara two text.', range });

    const result = resolveSelection(container);
    expect(result!.text).toBe('Para one text.\n\nPara two text.');
  });

  it('resolves a drag that ends outside the container, clamped to it', () => {
    // Releasing the mouse in the sheet's empty area leaves the range ending
    // outside the prose, so its common ancestor is a layout wrapper ABOVE the
    // container. Rejecting on containment threw the whole selection away: no
    // pill, no painted mark, and a right-click that fell through to the
    // browser's menu.
    document.body.innerHTML =
      '<div id="page"><div id="root">The quick brown fox jumps over the lazy dog</div><div id="after">trailing</div></div>';
    const container = document.getElementById('root')!;
    const textNode = container.firstChild!;
    const outside = document.getElementById('after')!.firstChild!;

    const range = document.createRange();
    range.setStart(textNode, 4);
    range.setEnd(outside, 8);

    mockSelection({ text: 'quick brown fox jumps over the lazy dogtrailing', range });

    const result = resolveSelection(container);
    expect(result).not.toBeNull();
    expect(result!.text).toBe('quick brown fox jumps over the lazy dog');
  });

  it('returns null when the selection does not touch the container at all', () => {
    document.body.innerHTML =
      '<div id="page"><div id="root">inside text</div><div id="after">outside text</div></div>';
    const container = document.getElementById('root')!;
    const outside = document.getElementById('after')!.firstChild!;

    const range = document.createRange();
    range.setStart(outside, 0);
    range.setEnd(outside, 7);

    mockSelection({ text: 'outside', range });
    expect(resolveSelection(container)).toBeNull();
  });

  it('returns correct contextBefore and contextAfter for a mid-document selection', () => {
    const content = 'The quick brown fox jumps over the lazy dog and then some more text follows';
    document.body.innerHTML = `<div id="root">${content}</div>`;
    const container = document.getElementById('root')!;
    const textNode = container.firstChild!;

    // Select "fox jumps"
    const selStart = content.indexOf('fox jumps');
    const selEnd = selStart + 'fox jumps'.length;

    const range = document.createRange();
    range.setStart(textNode, selStart);
    range.setEnd(textNode, selEnd);

    mockSelection({ text: 'fox jumps', range });

    const result = resolveSelection(container);
    expect(result).not.toBeNull();
    expect(result!.text).toBe('fox jumps');
    expect(result!.contextBefore).toBe(content.slice(Math.max(0, selStart - 40), selStart));
    expect(result!.contextAfter).toBe(content.slice(selEnd, selEnd + 40));
    expect(result!.offset).toBe(selStart);
  });

  it('handles leading whitespace in selection correctly', () => {
    // Simpler: content "Hello  World Goodbye"
    document.body.innerHTML = '<div id="root">Hello  World Goodbye</div>';
    const container2 = document.getElementById('root')!;
    const textNode2 = container2.firstChild!;

    // Select "  World" (positions 5-12) — raw has leading spaces, trim gives "World"
    const range = document.createRange();
    range.setStart(textNode2, 5);
    range.setEnd(textNode2, 12);

    mockSelection({ text: '  World', range });

    const result = resolveSelection(container2);
    expect(result).not.toBeNull();
    // Trimmed text should be "World"
    expect(result!.text).toBe('World');
    // Leading whitespace is 2 chars, so adjustedStart = 5 + 2 = 7
    // contextBefore should be content[max(0, 7-40) .. 7] = "Hello  "
    expect(result!.contextBefore).toBe('Hello  ');
    // selEnd = 7 + 5 = 12, contextAfter = content[12..52] = " Goodbye"
    expect(result!.contextAfter).toBe(' Goodbye');
    expect(result!.offset).toBe(7);
  });

  it('anchors a selection inside a drawn diagram to the whole label, with the diagram for context', () => {
    document.body.innerHTML =
      '<div id="root"><p>Intro text.</p><div id="diagram"><svg xmlns="http://www.w3.org/2000/svg">' +
      '<style>.node{fill:red}</style>' +
      '<g><foreignObject><div><span>Server and store</span></div></foreignObject></g>' +
      '<g><foreignObject><div><span>Web client</span></div></foreignObject></g>' +
      '</svg></div></div>';
    const container = document.getElementById('root')!;
    const diagram = document.getElementById('diagram')!;
    markDiagram(diagram, 2);
    const label = diagram.querySelectorAll('span')[1].firstChild!;

    // Only "client" is selected; the anchor takes the whole label.
    const range = document.createRange();
    range.setStart(label, 4);
    range.setEnd(label, 10);
    mockSelection({ text: 'client', range });

    const result = resolveSelection(container);
    expect(result).toMatchObject({
      text: 'Web client',
      contextBefore: 'Server and store',
      contextAfter: '',
      offset: 'Intro text.Server and store'.length,
      diagramIndex: 2,
    });
  });

  it('accepts a one-character diagram label, which text outside diagrams would refuse', () => {
    document.body.innerHTML =
      '<div id="root"><div id="diagram"><svg xmlns="http://www.w3.org/2000/svg">' +
      '<text>A</text><text>B</text></svg></div></div>';
    const container = document.getElementById('root')!;
    const diagram = document.getElementById('diagram')!;
    markDiagram(diagram, 0);
    const label = diagram.querySelectorAll('text')[1].firstChild!;

    const range = document.createRange();
    range.setStart(label, 0);
    range.setEnd(label, 1);
    mockSelection({ text: 'B', range });

    expect(resolveSelection(container)).toMatchObject({
      text: 'B',
      contextBefore: 'A',
      offset: 1,
      diagramIndex: 0,
    });
  });

  it('treats a lookalike element the document wrote as ordinary text', () => {
    document.body.innerHTML =
      '<div id="root"><div class="mermaid-block" data-diagram-index="0">Fake label</div></div>';
    const container = document.getElementById('root')!;
    const textNode = container.firstChild!.firstChild!;
    const range = document.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, 4);
    mockSelection({ text: 'Fake', range });

    const result = resolveSelection(container);
    expect(result?.text).toBe('Fake');
    expect(result?.diagramIndex).toBeUndefined();
  });
});
