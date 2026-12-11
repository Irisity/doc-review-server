import { describe, expect, it } from 'vitest';
import { diffWords, MAX_WORD_EDITS, tokenize, type WordEdit } from './word-diff';

/** Each edit as its type and its text, so a test reads like the change it checks. */
function readable(edits: WordEdit[] | null) {
  return edits?.map((edit) => [
    edit.type,
    (edit.type === 'added' ? edit.new : edit.old).map((t) => t.text).join(''),
  ]);
}

describe('tokenize', () => {
  it('keeps a word with accents, digits and underscores whole, and splits off punctuation', () => {
    expect(tokenize('Café_2 runs, ok.').map((t) => t.text)).toEqual([
      'Café_2',
      ' ',
      'runs',
      ',',
      ' ',
      'ok',
      '.',
    ]);
  });

  it('gives each token its offset in the text', () => {
    expect(tokenize('a  bc').map((t) => t.start)).toEqual([0, 1, 3]);
  });
});

describe('diffWords', () => {
  it('finds one changed word in a sentence', () => {
    expect(readable(diffWords('skip their work here', 'skip their writes here'))).toEqual([
      ['same', 'skip their '],
      ['removed', 'work'],
      ['added', 'writes'],
      ['same', ' here'],
    ]);
  });

  it('finds no change when only the whitespace between words changed', () => {
    expect(readable(diffWords('one two\nthree', 'one\ntwo  three'))).toEqual([
      ['same', 'one two\nthree'],
    ]);
  });

  it('joins two changes that only a short kept word separates', () => {
    expect(readable(diffWords('The quick brown fox jumps.', 'A slow brown dog jumps.'))).toEqual([
      ['removed', 'The quick'],
      ['added', 'A slow'],
      ['same', ' brown '],
      ['removed', 'fox'],
      ['added', 'dog'],
      ['same', ' jumps.'],
    ]);
  });

  it('keeps a kept run that holds more text than either change around it', () => {
    const edits = diffWords('a keeps this long stretch b', 'x keeps this long stretch y');
    expect(readable(edits)).toEqual([
      ['removed', 'a'],
      ['added', 'x'],
      ['same', ' keeps this long stretch '],
      ['removed', 'b'],
      ['added', 'y'],
    ]);
  });

  it('gives up when the texts differ by more tokens than it searches for', () => {
    const words = (prefix: string) =>
      Array.from({ length: MAX_WORD_EDITS }, (_, i) => `${prefix}${i}`).join(' ');
    expect(diffWords(words('a'), words('b'))).toBeNull();
  });
});

describe('tokenize with breaks', () => {
  it('splits a word where one block meets the next with no space', () => {
    expect(tokenize('CostsFuel1', [5]).map((token) => token.text)).toEqual(['Costs', 'Fuel1']);
  });

  it('splits at several breaks, two of them inside one word', () => {
    expect(tokenize('AlphaBetaGamma delta', [5, 9, 9, 14, 15]).map((token) => token.text)).toEqual([
      'Alpha',
      'Beta',
      'Gamma',
      ' ',
      'delta',
    ]);
    expect(tokenize('AlphaBeta GammaDelta', [0, 5, 15]).map((token) => token.start)).toEqual([
      0, 5, 9, 10, 15,
    ]);
  });
});
