import { describe, expect, it } from 'vitest';
import { lineStartOffset, renderRevisionHtml } from './render-revision';

describe('renderRevisionHtml', () => {
  it('resolves links against the document path and keeps highlighting through the sanitizer', () => {
    const html = renderRevisionHtml(
      'See [the design](../design.md).\n\n```js\nlet x = 1;\n```\n',
      'docs/plans/m2.md',
    );
    expect(html).toContain('data-mdr-local-md="docs/design.md"');
    expect(html).toContain('hljs-keyword');
  });
});

describe('lineStartOffset', () => {
  it('gives the offset where a line starts', () => {
    expect(lineStartOffset('one\ntwo\nthree', 3)).toBe(8);
  });

  it('gives zero for the first line', () => {
    expect(lineStartOffset('one\ntwo', 1)).toBe(0);
  });

  it('gives the end of the text for a line past the end', () => {
    expect(lineStartOffset('one\ntwo', 9)).toBe(7);
  });
});
