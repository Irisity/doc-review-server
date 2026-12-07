import { describe, expect, it } from 'vitest';
import { buildAddress, parseAddress } from './address';

describe('parseAddress', () => {
  it('reads the review, document and revision from a review page address', () => {
    expect(parseAddress('/r/abc', '?document=d1&revision=2')).toEqual({
      reviewId: 'abc',
      documentId: 'd1',
      revision: 2,
    });
  });

  it('leaves out the document and revision when the address has none', () => {
    expect(parseAddress('/r/abc', '')).toEqual({ reviewId: 'abc' });
  });

  it('ignores a revision that is not a whole number above zero', () => {
    expect(parseAddress('/r/abc', '?revision=0')).toEqual({ reviewId: 'abc' });
    expect(parseAddress('/r/abc', '?revision=two')).toEqual({ reviewId: 'abc' });
    expect(parseAddress('/r/abc', '?revision=1.5')).toEqual({ reviewId: 'abc' });
  });

  it('reads the older revision of a diff', () => {
    expect(parseAddress('/r/abc', '?document=d1&revision=3&compare=1')).toEqual({
      reviewId: 'abc',
      documentId: 'd1',
      revision: 3,
      compare: 1,
    });
  });

  it('ignores an older revision at or after the revision, or without one', () => {
    expect(parseAddress('/r/abc', '?revision=2&compare=2')).toEqual({
      reviewId: 'abc',
      revision: 2,
    });
    expect(parseAddress('/r/abc', '?revision=2&compare=3')).toEqual({
      reviewId: 'abc',
      revision: 2,
    });
    expect(parseAddress('/r/abc', '?compare=1')).toEqual({ reviewId: 'abc' });
  });

  it('returns null for a path that is not a review page', () => {
    expect(parseAddress('/', '')).toBeNull();
    expect(parseAddress('/r/abc/extra', '')).toBeNull();
  });
});

describe('buildAddress', () => {
  it('builds an address that parseAddress reads back the same', () => {
    const address = { reviewId: 'a/b?c#d', documentId: 'd/1&x=2#y', revision: 3, compare: 2 };
    const built = new URL(buildAddress(address), 'http://localhost');
    expect(parseAddress(built.pathname, built.search)).toEqual(address);
  });

  it('builds a bare review address when no document or revision is given', () => {
    expect(buildAddress({ reviewId: 'abc' })).toBe('/r/abc');
  });
});
