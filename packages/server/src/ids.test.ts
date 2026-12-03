import { describe, expect, it } from 'vitest';
import { randomId } from './ids';

describe('randomId', () => {
  it('writes 128 bits as 26 base32 characters after the prefix', () => {
    expect(randomId('r')).toMatch(/^r_[a-z2-7]{26}$/);
  });

  it('gives a different id each time', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => randomId('c')));

    expect(ids.size).toBe(1000);
  });
});
