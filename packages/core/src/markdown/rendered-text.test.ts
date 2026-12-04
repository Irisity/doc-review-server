import { describe, expect, it } from 'vitest';
import type { RenderedText, SourceSpan } from '../format';
import { sourceSpan } from '../source-span';
import type { Root } from 'hast';
import { renderMarkdownRevision } from './plugin';
import { buildRenderedText } from './rendered-text';

function rendered(source: string): RenderedText {
  return renderMarkdownRevision(source).rendered;
}

/** Where `quote` first appears in the rendered text of `source`. */
function find(text: RenderedText, quote: string): number {
  const at = text.text.indexOf(quote);
  if (at === -1) throw new Error(`${JSON.stringify(quote)} is not in ${JSON.stringify(text.text)}`);
  return at;
}

/** The source span that `quote`, the first time it is rendered, came from. */
function spanOf(source: string, quote: string): SourceSpan | null {
  const text = rendered(source);
  const at = find(text, quote);
  return sourceSpan(text, at, at + quote.length);
}

/** The source text that `quote`, the first time it is rendered, came from. */
function sourceOf(source: string, quote: string): string | null {
  const span = spanOf(source, quote);
  return span && source.slice(span.start, span.end);
}

/** Whether no character of `quote`, the first time it is rendered, is traced. */
function untraced(source: string, quote: string): boolean {
  const text = rendered(source);
  const at = find(text, quote);
  return Array.from(text.sourceStart.subarray(at, at + quote.length)).every((s) => s === -1);
}

describe('rendered text', () => {
  it('reads the text a reader sees, without markup', () => {
    expect(rendered('# Title\n\nSome **bold** text.').text).toBe('Title\nSome bold text.');
  });

  it('leaves out the text of elements a reader never sees', () => {
    const tree: Root = {
      type: 'root',
      children: [
        {
          type: 'element',
          tagName: 'p',
          properties: {},
          children: [
            { type: 'text', value: 'shown' },
            {
              type: 'element',
              tagName: 'title',
              properties: {},
              children: [{ type: 'text', value: 'hidden' }],
            },
          ],
        },
      ],
    };
    expect(buildRenderedText(tree, 'shown').text).toBe('shown');
  });
});

describe('tracing rendered text to the source', () => {
  it('traces a paragraph character for character', () => {
    const source = 'Hello **world** again.';
    expect(spanOf(source, 'world')).toEqual({ start: 8, end: 13 });
  });

  it("skips the indentation of a list item's continuation lines", () => {
    expect(sourceOf('- one\n  two\n    three', 'one\ntwo\nthree')).toBe('one\n  two\n    three');
  });

  it("skips the markers of a block quote's continuation lines", () => {
    expect(sourceOf('> one\n> two\n>three', 'one\ntwo\nthree')).toBe('one\n> two\n>three');
  });

  it('skips both the indentation and the markers of a quote inside a list item', () => {
    expect(sourceOf('- item\n\n  > quoted\n  > more', 'quoted\nmore')).toBe('quoted\n  > more');
  });

  it('drops trailing spaces before a soft line break, as the renderer does', () => {
    expect(sourceOf('one \ntwo', 'one\ntwo')).toBe('one \ntwo');
  });

  it('traces text on both sides of a hard line break', () => {
    const source = 'one  \ntwo\\\nthree';
    expect(sourceOf(source, 'two')).toBe('two');
    expect(spanOf(source, 'three')).toEqual({ start: 11, end: 16 });
  });

  it('traces a backslash escape to the escape and the character together', () => {
    expect(sourceOf('a \\* b', 'a * b')).toBe('a \\* b');
  });

  it('traces a character reference to the whole reference', () => {
    const source = 'a &amp; b &#169; c';
    expect(sourceOf(source, '&')).toBe('&amp;');
    expect(sourceOf(source, '& b ©')).toBe('&amp; b &#169;');
  });

  it('traces an escaped pipe in a table cell', () => {
    expect(sourceOf('| a |\n| - |\n| x \\| y |', 'x | y')).toBe('x \\| y');
  });

  it('traces inline code inside its backticks', () => {
    expect(spanOf('Run `npm test` now.', 'npm test')).toEqual({ start: 5, end: 13 });
    expect(sourceOf('`` `x` ``', '`x`')).toBe('`x`');
  });

  it('traces a line break inside inline code, which renders as a space', () => {
    expect(sourceOf('`a\nb`', 'a b')).toBe('a\nb');
    expect(sourceOf('- `a\n  b`', 'a b')).toBe('a\n  b');
  });

  it("traces a fenced code block's text below its fence, not to the info string", () => {
    const source = '```a\na\n```';
    expect(spanOf(source, 'a')).toEqual({ start: 5, end: 6 });
  });

  it('keeps the indentation inside a code block that a list item indents', () => {
    const source = '- x\n\n  ```\n  one\n    two\n  ```';
    expect(spanOf(source, '  two')).toEqual({
      start: source.indexOf('    two') + 2,
      end: source.indexOf('two') + 3,
    });
  });

  it('traces a code block past the blank line it drops after its fence', () => {
    const source = '```\n\n\ncode\n```';
    const text = rendered(source);
    expect(text.text).toBe('\ncode\n');
    expect(Array.from(text.sourceStart)).toEqual([5, 6, 7, 8, 9, 10]);
    expect(spanOf('- x\n\n  ```\n  \n    y\n  ```', '  y')).not.toBeNull();
  });

  it('traces the last line of an indented code block, line break included', () => {
    expect(sourceOf('    one\n      two\n\nafter', '  two\n')).toBe('  two\n');
  });

  it('traces a code block inside a block quote', () => {
    const source = '> ```\n> quoted\n>   indented\n> ```';
    expect(sourceOf(source, 'quoted\n  indented')).toBe('quoted\n>   indented');
  });

  it('traces a task list item past its checkbox', () => {
    expect(sourceOf('- [ ] open\n- [x] done\n  more', 'done\nmore')).toBe('done\n  more');
  });

  it('traces text that follows a code block in a tight list item', () => {
    const source = '1. Run:\n   ```\n   cmd\n   ```\n   Then go.';
    expect(spanOf(source, 'Then go.')).toEqual({
      start: source.indexOf('Then go.'),
      end: source.length,
    });
  });

  it('traces YAML and TOML frontmatter below the opening fence', () => {
    const yaml = '---\ntitle: A\nlist:\n  - x\n---\n\nText';
    expect(spanOf(yaml, 'title: A\nlist:\n  - x')).toEqual({ start: 4, end: 24 });
    expect(spanOf('+++\na = 1\n+++\n\nText', 'a = 1')).toEqual({ start: 4, end: 9 });
  });

  it('traces the body of a rendered HTML comment', () => {
    expect(spanOf('<!-- a note -->', ' a note ')).toEqual({ start: 4, end: 12 });
    expect(sourceOf('<!--\nline one\n  line two\n-->', 'line one\n  line two')).toBe(
      'line one\n  line two',
    );
    expect(sourceOf('> <!-- a\n> b -->', 'a\nb')).toBe('a\n> b');
  });

  it('traces text inside raw HTML, character references included', () => {
    expect(sourceOf('<div>\nRaw &amp; <b>bold</b>\n</div>', 'Raw & bold')).toBe(
      'Raw &amp; <b>bold',
    );
  });

  it('indexes a source that starts with a byte-order mark', () => {
    expect(spanOf('﻿Hello', 'Hello')).toEqual({ start: 1, end: 6 });
  });

  it('leaves text that the renderer generated untraced', () => {
    const footnotes = 'Ref[^1].\n\n[^1]: Note.';
    expect(untraced(footnotes, 'Footnotes')).toBe(true);
    expect(untraced('# A\n\nB', '\n')).toBe(true);
  });

  it('leaves text untraced where a tab in the source became spaces', () => {
    // The list item takes part of the tab's width as its indentation, and the
    // renderer writes the rest as spaces, which match no source character.
    expect(untraced('- a\n\n\t\tcode line', 'code line')).toBe(true);
  });
});

describe('rendered text blocks', () => {
  const source = '# Title\n\n- one\n- two\n\n```mermaid\ngraph TD\n  A[Start] --> B\n```\n\nAfter.';

  it('lists each annotated block with its source span and its rendered text, parents first', () => {
    const text = rendered(source);
    const list = text.blocks.find((b) =>
      source.slice(b.span.start, b.span.end).startsWith('- one'),
    );
    const item = text.blocks.find((b) => source.slice(b.span.start, b.span.end) === '- two');
    expect(list).toBeDefined();
    expect(item).toBeDefined();
    expect(text.text.slice(item!.start, item!.end)).toBe('two');
    expect(text.blocks.indexOf(list!)).toBeLessThan(text.blocks.indexOf(item!));
  });

  it('lists a Mermaid diagram with its whole fenced block and the code the server renders', () => {
    const text = rendered(source);
    expect(text.diagrams).toHaveLength(1);
    const [diagram] = text.diagrams;
    expect(source.slice(diagram.span.start, diagram.span.end)).toBe(
      '```mermaid\ngraph TD\n  A[Start] --> B\n```',
    );
    expect(text.text.slice(diagram.start, diagram.end)).toBe('graph TD\n  A[Start] --> B\n');
  });

  it('lists no diagram for a code block in another language', () => {
    expect(rendered('```js\nlet a;\n```').diagrams).toEqual([]);
  });

  it('counts a byte-order mark in a diagram span, as in every other span', () => {
    const [diagram] = rendered('﻿```mermaid\ngraph TD\n```').diagrams;
    expect(diagram.span).toEqual({ start: 1, end: 24 });
  });
});
