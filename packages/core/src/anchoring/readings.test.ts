import { describe, expect, it } from 'vitest';
import { quoteReadings } from './readings';

describe('quoteReadings', () => {
  it('reads a quote copied from the source the way it renders', () => {
    expect(quoteReadings('The **probe** runs [every 30 s](#timing).')[0]).toBe(
      'The probe runs every 30 s.',
    );
  });

  it('drops the marks of an emphasis that the quote cuts in half', () => {
    expect(quoteReadings('**Status: draft')).toContain('Status: draft');
  });

  it('keeps an underscore inside a word and a lone star between spaces', () => {
    expect(quoteReadings('snake_case and 2 * 3').at(-1)).toBe('snake_case and 2 * 3');
  });

  it('gives a plain quote once', () => {
    expect(quoteReadings('plain words')).toEqual(['plain words']);
  });
});
