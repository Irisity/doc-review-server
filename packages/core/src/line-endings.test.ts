import { describe, expect, it } from 'vitest';
import { normalizeLineEndings } from './line-endings';

describe('normalizeLineEndings', () => {
  it('converts Windows line endings to newlines', () => {
    expect(normalizeLineEndings('one\r\ntwo\r\n')).toBe('one\ntwo\n');
  });

  it('converts a lone carriage return to a newline', () => {
    expect(normalizeLineEndings('one\rtwo')).toBe('one\ntwo');
  });

  it('leaves newlines alone and keeps the number of lines', () => {
    const source = 'one\n\r\ntwo\r\rthree\n';
    const normalized = normalizeLineEndings(source);
    expect(normalized).toBe('one\n\ntwo\n\nthree\n');
    expect(normalized.split('\n')).toHaveLength(6);
  });
});
