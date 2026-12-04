import { describe, expect, it } from 'vitest';
import type { RenderedText } from './format';
import { sourceLines, sourceSpan } from './source-span';

/** Rendered text "ab\ncd" from source "ab\n\ncd", with the line break generated. */
const rendered: RenderedText = {
  text: 'ab\ncd',
  sourceStart: Int32Array.from([0, 1, -1, 4, 5]),
  sourceEnd: Int32Array.from([1, 2, -1, 5, 6]),
  blocks: [],
  diagrams: [],
};

describe('sourceSpan', () => {
  it('spans from the start of the first character to the end of the last', () => {
    expect(sourceSpan(rendered, 1, 4)).toEqual({ start: 1, end: 5 });
  });

  it('gives no span for an empty range', () => {
    expect(sourceSpan(rendered, 2, 2)).toBeNull();
  });

  it('gives no span for a range outside the text', () => {
    expect(sourceSpan(rendered, 3, 9)).toBeNull();
    expect(sourceSpan(rendered, -1, 2)).toBeNull();
  });

  it('gives no span when either end is untraced', () => {
    expect(sourceSpan(rendered, 2, 4)).toBeNull();
    expect(sourceSpan(rendered, 0, 3)).toBeNull();
  });
});

describe('sourceLines', () => {
  const source = 'one\ntwo\nthree\n';

  it('numbers lines from 1', () => {
    expect(sourceLines(source, { start: 0, end: 3 })).toEqual({ start: 1, end: 1 });
  });

  it('covers every line the span touches', () => {
    expect(sourceLines(source, { start: 5, end: 10 })).toEqual({ start: 2, end: 3 });
  });

  it('ends on the line whose line break ends the span', () => {
    expect(sourceLines(source, { start: 4, end: 8 })).toEqual({ start: 2, end: 2 });
  });
});
