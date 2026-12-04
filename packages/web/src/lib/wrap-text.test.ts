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

import { renderMarkdown } from '@doc-review/core';
import { describe, expect, it, vi } from 'vitest';
import { sanitizeRenderedMarkdown } from './sanitize-html';
import { getVisibleTextContent } from './visible-text';
import { createWrapTextIndex, wrapText } from './wrap-text';

// The comment highlight pass shares one WrapTextIndex across its wrapText
// calls. The index is only a shortcut: every call must leave exactly the DOM,
// and report exactly the result, that the same call makes without it.

const MARKDOWN = `# Garden notes

Tomatoes need **steady water** and *warm soil*. Check the \`soil probe\` each morning,
then check it again at dusk. Peppers like the same bed.

- Water the **tomato
  bed** first
- Then the pepper bed, then the basil
  - Basil wants light water

| Plant | Spacing | Water |
| --- | --- | --- |
| Tomato | 60cm | daily |
| Pepper | 45cm | daily |

> Rotate crops yearly so the beds stay healthy. Compost in autumn.

\`\`\`js
const bed = { rows: 4, cols: 8 };
\`\`\`

Tomatoes need steady water. Tomatoes need steady water, again.

<span> </span>Raw inline <em></em>html at the top <strong>level</strong> here.

Final paragraph with ~~struck text~~ and a [link to the plan](https://example.com).
`;

const HAND_HTML =
  'Loose top-level text before a block.<p>First <strong>bold <em>nested</em></strong> run.</p>' +
  '<span>inline at the top</span><span>  </span>' +
  '<ul><li>one <code>chip text</code> two</li><li>three</li></ul>' +
  '<svg><defs>hidden defs</defs><text>visible label</text></svg>' +
  '<p>Repeat repeat repeat repeat.</p>Trailing top-level text.';

/** A small deterministic PRNG so every run checks the same anchors. */
function prng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

interface Call {
  text: string;
  hint?: number;
  before?: string;
  after?: string;
}

function callsFor(fullText: string, seed: number, count: number): Call[] {
  const rand = prng(seed);
  const calls: Call[] = [];
  for (let i = 0; i < count; i++) {
    const start = Math.floor(rand() * Math.max(1, fullText.length - 3));
    const len = 2 + Math.floor(rand() * 60);
    const text = fullText.slice(start, start + len);
    if (!text.trim()) continue;
    const mode = Math.floor(rand() * 4);
    calls.push({
      text,
      hint: mode === 0 ? undefined : start + Math.floor(rand() * 10) - 5,
      before: mode === 2 ? fullText.slice(Math.max(0, start - 20), start) : undefined,
      after: mode === 3 ? fullText.slice(start + len, start + len + 20) : undefined,
    });
  }
  // A miss, which must leave both copies alone.
  calls.push({ text: 'text that appears nowhere in the document' });
  return calls;
}

function fresh(html: string): HTMLElement {
  const el = document.createElement('div');
  el.innerHTML = html;
  document.body.appendChild(el);
  return el;
}

/** Returns how many calls ran on a built index, so a test can tell it was used. */
function expectSameAsUnindexed(html: string, seed: number, count: number): number {
  let indexedCalls = 0;
  const plain = fresh(html);
  const fast = fresh(html);
  const index = createWrapTextIndex(fast);
  const calls = callsFor(getVisibleTextContent(plain), seed, count);
  calls.forEach((call, i) => {
    const configure = (mark: HTMLElement) => {
      mark.className = 'comment-highlight';
      mark.dataset.commentIds = `c${i}`;
    };
    const a = wrapText(plain, call.text, configure, call.hint, call.before, call.after);
    if (index.segments) indexedCalls++;
    const b = wrapText(
      fast,
      call.text,
      configure,
      call.hint,
      call.before,
      call.after,
      undefined,
      false,
      index,
    );
    expect(b, `call ${i}: ${JSON.stringify(call.text)}`).toBe(a);
    expect(fast.innerHTML, `call ${i}: ${JSON.stringify(call.text)}`).toBe(plain.innerHTML);
  });
  plain.remove();
  fast.remove();
  return indexedCalls;
}

// Each of the two randomized tests makes hundreds of wraps, which takes a
// second or two alone and can pass the default 5 seconds when every test file
// runs at once.
const RANDOMIZED_TIMEOUT_MS = 20_000;

describe('wrapText with a shared index', () => {
  it(
    'paints a rendered document exactly as the full walk does',
    () => {
      const html = sanitizeRenderedMarkdown(renderMarkdown(MARKDOWN, 'notes.md'));
      for (const seed of [1, 2, 3, 4, 5]) {
        // Most calls take the indexed path; the rest fell back after a wrap
        // changed what the index records.
        expect(expectSameAsUnindexed(html, seed, 80)).toBeGreaterThan(40);
      }
    },
    RANDOMIZED_TIMEOUT_MS,
  );

  it(
    'matches the full walk where wraps change the top level or drop whitespace',
    () => {
      for (const seed of [11, 12, 13, 14, 15, 16]) expectSameAsUnindexed(HAND_HTML, seed, 60);
    },
    RANDOMIZED_TIMEOUT_MS,
  );

  it('notices a wrap across top-level text that moves an empty node into its mark', () => {
    // The first wrap, inside the paragraph, builds the index. The second runs
    // across two top-level text runs: the <img> (or <br>, or comment) between
    // them moves into the new mark, so the container keeps its child count
    // while both runs change length. The third lands in the second run.
    for (const html of [
      '<p>First paragraph here.</p>\nHello <img src="x.png" alt=""> world, and more after it.',
      '<p>First paragraph here.</p>Start here<br>then the second line<!-- note --> and the third.',
    ]) {
      const plain = fresh(html);
      const fast = fresh(html);
      const index = createWrapTextIndex(fast);
      const text = getVisibleTextContent(plain);
      const tail = text.slice('First paragraph here.'.length);
      const anchors = ['paragraph', tail.slice(3, tail.length - 12), tail.slice(-10, -4)];
      anchors.forEach((anchor, i) => {
        const configure = (mark: HTMLElement) => {
          mark.dataset.commentIds = `c${i}`;
        };
        const a = wrapText(plain, anchor, configure);
        const b = wrapText(
          fast,
          anchor,
          configure,
          undefined,
          undefined,
          undefined,
          undefined,
          false,
          index,
        );
        expect(b, `anchor ${JSON.stringify(anchor)}`).toBe(a);
        expect(fast.innerHTML, `anchor ${JSON.stringify(anchor)}`).toBe(plain.innerHTML);
      });
      plain.remove();
      fast.remove();
    }
  });

  it('paints overlapping and repeated anchors the same way', () => {
    const html = sanitizeRenderedMarkdown(renderMarkdown(MARKDOWN, 'notes.md'));
    const plain = fresh(html);
    const fast = fresh(html);
    const index = createWrapTextIndex(fast);
    const anchors = [
      'steady water',
      'Tomatoes need steady water',
      'need steady',
      'steady water',
      'tomato\nbed',
      'Pepper | 45cm',
      'chip',
      'soil probe each morning',
    ];
    anchors.forEach((text, i) => {
      const configure = (mark: HTMLElement) => {
        mark.dataset.commentIds = `c${i}`;
      };
      const a = wrapText(plain, text, configure);
      const b = wrapText(
        fast,
        text,
        configure,
        undefined,
        undefined,
        undefined,
        undefined,
        false,
        index,
      );
      expect(b).toBe(a);
      expect(fast.innerHTML).toBe(plain.innerHTML);
    });
  });

  it('builds the index on the first wrap and reuses it after', () => {
    const container = fresh(sanitizeRenderedMarkdown(renderMarkdown(MARKDOWN, 'notes.md')));
    const index = createWrapTextIndex(container);
    expect(index.segments).toBeNull();
    wrapText(
      container,
      'warm soil',
      () => {},
      undefined,
      undefined,
      undefined,
      undefined,
      false,
      index,
    );
    expect(index.segments).not.toBeNull();
    expect(index.fullText).toBe(getVisibleTextContent(container));
    wrapText(
      container,
      'basil',
      () => {},
      undefined,
      undefined,
      undefined,
      undefined,
      false,
      index,
    );
    expect(index.segments).not.toBeNull();
    expect(index.fullText).toBe(getVisibleTextContent(container));
    container.remove();
  });

  it('is ignored for another container', () => {
    const a = fresh('<p>alpha beta</p>');
    const b = fresh('<p>gamma delta</p>');
    const index = createWrapTextIndex(a);
    expect(
      wrapText(b, 'delta', () => {}, undefined, undefined, undefined, undefined, false, index),
    ).toBe(true);
    expect(b.querySelector('mark')?.textContent).toBe('delta');
    a.remove();
    b.remove();
  });
});

describe('wrapText return value', () => {
  // The unpainted-anchor report (#99) hinges on this: the highlight pass
  // reads wrapText's return value to tell a real miss (the text is not in the
  // render) apart from a mark it successfully painted, so every "no match"
  // path has to report false and every path that actually marks something,
  // false or not, has to report true.
  it('returns true and wraps a <mark> when the text is found', () => {
    const container = document.createElement('div');
    container.innerHTML = '<p>Hello world</p>';
    const result = wrapText(container, 'world', (mark) => {
      mark.className = 'comment-highlight';
    });
    expect(result).toBe(true);
    expect(container.querySelector('mark.comment-highlight')?.textContent).toBe('world');
  });

  it('returns false when the text has no match anywhere in the container', () => {
    const container = document.createElement('div');
    container.innerHTML = '<p>Hello world</p>';
    const result = wrapText(container, 'a phrase that is not in the document', () => {});
    expect(result).toBe(false);
    expect(container.querySelector('mark')).toBeNull();
  });

  it('returns false for a container with no text nodes at all', () => {
    const container = document.createElement('div');
    const result = wrapText(container, 'anything', () => {});
    expect(result).toBe(false);
  });

  it('returns true when the match lands in an SVG <text> label, even though no HTML <mark> is created', () => {
    const container = document.createElement('div');
    container.innerHTML =
      '<div class="mermaid-block"><svg><text>POST /auth/login</text></svg></div>';
    const onSvgText = vi.fn();
    const result = wrapText(
      container,
      'auth',
      () => {},
      undefined,
      undefined,
      undefined,
      onSvgText,
    );
    expect(result).toBe(true);
    expect(onSvgText).toHaveBeenCalledTimes(1);
    // SVG <text> cannot hold an HTML <mark> child, so the redirect to
    // onSvgText must be the only thing that happened.
    expect(container.querySelector('mark')).toBeNull();
  });
});

describe('wrapText across inline code chips', () => {
  // A highlight that ends or starts partway into an inline code span used to
  // split the <code> in two. Each half kept the chip's padding, so the line
  // reflowed under the reader as soon as the selection landed.
  const paint = (html: string, text: string) => {
    const container = document.createElement('div');
    container.innerHTML = html;
    wrapText(container, text, (mark) => {
      mark.className = 'selection-highlight';
    });
    return container;
  };

  it('does not split a code chip the highlight ends inside', () => {
    const container = paint(
      '<p>notes (<code>slack.md</code>, <code>jira.md</code>, <code>code.md</code>)</p>',
      'notes (slack.md, ji',
    );
    const codes = Array.from(container.querySelectorAll('code')).map((c) => c.textContent);
    expect(codes).toEqual(['slack.md', 'jira.md', 'code.md']);
    const marked = Array.from(container.querySelectorAll('mark.selection-highlight'))
      .map((m) => m.textContent)
      .join('');
    expect(marked).toBe('notes (slack.md, ji');
    expect(container.querySelector('code mark.selection-highlight')?.textContent).toBe('ji');
  });

  it('does not split a code chip the highlight starts inside', () => {
    const container = paint('<p>see <code>jira.md</code> and more</p>', 'ra.md and');
    const codes = Array.from(container.querySelectorAll('code')).map((c) => c.textContent);
    expect(codes).toEqual(['jira.md']);
    expect(container.querySelector('code mark.selection-highlight')?.textContent).toBe('ra.md');
    expect(container.textContent).toBe('see jira.md and more');
  });

  it('keeps a code chip covered from its first character whole inside the mark', () => {
    const container = paint('<p>see <code>jira.md</code> and more</p>', 'jira.md and');
    expect(container.querySelectorAll('code')).toHaveLength(1);
    expect(container.querySelector('mark.selection-highlight > code')?.textContent).toBe('jira.md');
  });

  it('does not split a code chip nested in bold', () => {
    const container = paint('<p>see <strong><code>jira.md</code></strong> end</p>', 'see ji');
    const codes = Array.from(container.querySelectorAll('code')).map((c) => c.textContent);
    expect(codes).toEqual(['jira.md']);
  });
});

describe('wrapText choosing between repeats', () => {
  const paint = (html: string, text: string, before?: string, after?: string, hint?: number) => {
    const container = document.createElement('div');
    container.innerHTML = html;
    wrapText(container, text, (mark) => (mark.dataset.commentIds = 'c1'), hint, before, after);
    return container;
  };

  it('picks the repeat whose surrounding text matches the context', () => {
    const container = paint(
      '<p>First, run the tests.</p><p>Then run the tests again.</p>',
      'run the tests',
      'Then ',
      ' again',
    );
    expect(container.querySelector('mark')?.closest('p')?.textContent).toBe(
      'Then run the tests again.',
    );
  });

  it('lets the context win over a hint that points at another repeat', () => {
    // A stored offset drifts after a diagram, so it only breaks ties.
    const container = paint('<p>alpha beta</p><p>gamma beta</p>', 'beta', 'gamma ', undefined, 6);
    expect(container.querySelector('mark')?.closest('p')?.textContent).toBe('gamma beta');
  });

  it('breaks a tie between repeats with the hint', () => {
    const container = paint('<p>beta</p><p>beta</p>', 'beta', undefined, undefined, 4);
    expect(container.querySelectorAll('p')[1].querySelector('mark')).not.toBeNull();
  });

  it('never matches inside an excluded range', () => {
    const container = document.createElement('div');
    container.innerHTML = '<div>Web client</div><p>The Web client draws it.</p>';
    const painted = wrapText(
      container,
      'Web client',
      (mark) => (mark.dataset.commentIds = 'c1'),
      undefined,
      undefined,
      undefined,
      undefined,
      false,
      undefined,
      [{ start: 0, end: 10 }],
    );
    expect(painted).toBe(true);
    expect(container.querySelector('mark')?.closest('p')).not.toBeNull();
  });
});
