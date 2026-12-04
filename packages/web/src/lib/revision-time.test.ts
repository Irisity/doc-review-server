import { describe, expect, it } from 'vitest';
import { formatRevisionTime, formatSinceTime } from './revision-time';

// Local times, so the tests hold in any time zone.
const NOW = new Date(2026, 11, 3, 15, 0);
const at = (...parts: [number, number, number, number, number]) => new Date(...parts).toISOString();

describe('formatRevisionTime', () => {
  it('says Today for a revision from earlier today', () => {
    expect(formatRevisionTime(at(2026, 11, 3, 10, 42), NOW, 'en-GB')).toBe('Today 10:42');
  });

  it('says Yesterday for a revision from the day before', () => {
    expect(formatRevisionTime(at(2026, 11, 2, 17, 48), NOW, 'en-GB')).toBe('Yesterday 17:48');
  });

  it('gives the date for an older revision from this year', () => {
    expect(formatRevisionTime(at(2026, 10, 30, 9, 5), NOW, 'en-GB')).toBe('30 Nov 09:05');
  });

  it('adds the year for a revision from an earlier year', () => {
    expect(formatRevisionTime(at(2025, 11, 30, 9, 5), NOW, 'en-GB')).toBe('30 Dec 2025 09:05');
  });

  it('shows a time it cannot read as written', () => {
    expect(formatRevisionTime('soon', NOW, 'en-GB')).toBe('soon');
  });
});

describe('formatSinceTime', () => {
  it('gives only the time for a time from earlier today', () => {
    expect(formatSinceTime(at(2026, 11, 3, 10, 42), NOW, 'en-GB')).toBe('10:42');
  });

  it('says yesterday in lower case for a time from the day before', () => {
    expect(formatSinceTime(at(2026, 11, 2, 17, 48), NOW, 'en-GB')).toBe('yesterday 17:48');
  });

  it('gives the date for an older time', () => {
    expect(formatSinceTime(at(2026, 10, 30, 9, 5), NOW, 'en-GB')).toBe('30 Nov 09:05');
  });
});
