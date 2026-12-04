import { describe, expect, it } from 'vitest';
import { carrySpan, mapOffset, sourceChanges } from './source-changes';

const OLD = 'one\ntwo\nthree\nfour\n';

/** The span of `text`'s first occurrence in `source`. */
function spanOf(source: string, text: string) {
  const start = source.indexOf(text);
  return { start, end: start + text.length };
}

describe('sourceChanges', () => {
  it('finds no change between equal sources', () => {
    expect(sourceChanges(OLD, OLD)).toEqual([]);
  });

  it('gives a replaced line as whole old and new lines with their line breaks', () => {
    const changes = sourceChanges(OLD, 'one\nTWO!\nthree\nfour\n');
    expect(changes).toEqual([{ oldStart: 4, oldEnd: 8, newStart: 4, newEnd: 9 }]);
  });

  it('gives an inserted line an empty old range', () => {
    const [change] = sourceChanges(OLD, 'one\nnew\ntwo\nthree\nfour\n');
    expect(change.oldStart).toBe(change.oldEnd);
    expect(change.newEnd - change.newStart).toBe('new\n'.length);
  });
});

describe('carrySpan', () => {
  it('shifts a span past an insertion before it', () => {
    const next = 'zero\none\ntwo\nthree\nfour\n';
    const carried = carrySpan(sourceChanges(OLD, next), spanOf(OLD, 'three'));
    expect(carried).toEqual(spanOf(next, 'three'));
  });

  it('leaves a span alone when the change comes after it', () => {
    const changes = sourceChanges(OLD, 'one\ntwo\nthree\nFOUR\n');
    expect(carrySpan(changes, spanOf(OLD, 'two'))).toEqual(spanOf(OLD, 'two'));
  });

  it('refuses a span on a changed line, even where its own words stayed', () => {
    const changes = sourceChanges(OLD, 'one\ntwo and more\nthree\nfour\n');
    expect(carrySpan(changes, spanOf(OLD, 'two'))).toBeNull();
  });

  it('refuses a span that lines were inserted into', () => {
    const changes = sourceChanges(OLD, 'one\ntwo\ninserted\nthree\nfour\n');
    expect(carrySpan(changes, spanOf(OLD, 'two\nthree'))).toBeNull();
  });

  it('keeps a span that lines were inserted right before', () => {
    const next = 'one\ninserted\ntwo\nthree\nfour\n';
    expect(carrySpan(sourceChanges(OLD, next), spanOf(OLD, 'two'))).toEqual(spanOf(next, 'two'));
  });

  it('shifts a span past a deletion before it', () => {
    const next = 'one\nthree\nfour\n';
    const carried = carrySpan(sourceChanges(OLD, next), spanOf(OLD, 'four'));
    expect(carried).toEqual(spanOf(next, 'four'));
  });
});

describe('mapOffset', () => {
  it('moves an offset inside a changed region to the start of its replacement', () => {
    const changes = sourceChanges(OLD, 'one\nzwei\nthree\nfour\n');
    expect(mapOffset(changes, OLD.indexOf('wo'))).toBe(4);
  });

  it('shifts an offset after a change by the change in length', () => {
    const next = 'one\ntwo two\nthree\nfour\n';
    expect(mapOffset(sourceChanges(OLD, next), OLD.indexOf('four'))).toBe(next.indexOf('four'));
  });
});
