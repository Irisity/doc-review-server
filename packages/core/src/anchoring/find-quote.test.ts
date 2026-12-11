import { describe, expect, it } from 'vitest';
import { htmlFormat } from '../html/plugin';
import { findQuote } from './find-quote';

const TEXT = 'The probe runs often. Later, the probe runs rarely. The end.';

describe('findQuote', () => {
  it('finds an exact quote', () => {
    expect(findQuote(TEXT, 'runs often')).toEqual({ start: 10, end: 20, tier: 'exact' });
  });

  it('chooses the repeat whose surroundings match the context', () => {
    const match = findQuote(TEXT, 'probe runs', { prefix: 'Later, the ', suffix: ' rarely' });
    expect(match?.start).toBe(TEXT.lastIndexOf('probe runs'));
  });

  it('chooses by context even when the hint points at another repeat', () => {
    const text = 'a probe b. c probe d.';
    const match = findQuote(text, 'probe', { prefix: 'c ', hint: 0 });
    expect(match?.start).toBe(text.lastIndexOf('probe'));
  });

  it('breaks a tie in context with the hint', () => {
    const text = 'probe, probe, probe';
    expect(findQuote(text, 'probe', { hint: 13 })?.start).toBe(14);
  });

  it('finds a copy of a common quote past the first thousand when the hint points at it', () => {
    const words = Array.from({ length: 1200 }, () => 'cat');
    words[1099] = 'xx-cat-yy';
    const text = words.join(' ');
    const at = text.indexOf('xx-cat-yy') + 3;
    const match = findQuote(text, 'cat', { prefix: 'xx-', suffix: '-yy', hint: at });
    expect(match?.start).toBe(at);
  });

  it('matches across a different run of whitespace', () => {
    const match = findQuote('one two\n  three', 'two three');
    expect(match).toEqual({ start: 4, end: 15, tier: 'whitespace' });
  });

  it('matches a quote written as markdown against the rendered text', () => {
    const match = findQuote(TEXT, 'the **probe** runs rarely');
    expect(match?.tier).toBe('formatting');
    expect(TEXT.slice(match!.start, match!.end)).toBe('the probe runs rarely');
  });

  it("reads a quote in the document's format when the caller gives the reading", () => {
    const { text } = htmlFormat.render('<p><b>a</b> *b*</p>').rendered;
    const quote = '<b>a</b> *b*';
    const match = findQuote(text, quote, { readQuote: htmlFormat.readQuote });
    expect(match?.tier).toBe('formatting');
    expect(text.slice(match!.start, match!.end)).toBe('a *b*');
    // Read as markdown, the quote is `a b`, which the text does not hold.
    expect(findQuote(text, quote)).toBeNull();
  });

  it('chooses by context in the whitespace tier too', () => {
    const text = 'x one  two y. z one two w.';
    const match = findQuote(text, 'one\ntwo', { prefix: 'z ' });
    expect(match?.start).toBe(text.lastIndexOf('one'));
  });

  it('never matches inside an excluded range', () => {
    const match = findQuote(TEXT, 'probe', { exclude: [{ start: 0, end: 20 }] });
    expect(match?.start).toBe(TEXT.lastIndexOf('probe'));
  });

  it('finds nothing for a missing or blank quote', () => {
    expect(findQuote(TEXT, 'absent words')).toBeNull();
    expect(findQuote(TEXT, '  ')).toBeNull();
  });
});
