import { describe, expect, it } from 'vitest';
import { compareVersions, isVersion } from './version';

describe('compareVersions', () => {
  it('orders versions by major, then minor, then patch', () => {
    expect(compareVersions('1.0.0', '0.9.9')).toBeGreaterThan(0);
    expect(compareVersions('0.2.0', '0.10.0')).toBeLessThan(0);
    expect(compareVersions('0.1.10', '0.1.9')).toBeGreaterThan(0);
  });

  it('returns zero for equal versions', () => {
    expect(compareVersions('0.1.0', '0.1.0')).toBe(0);
  });
});

describe('isVersion', () => {
  it('accepts three dot-separated numbers', () => {
    expect(isVersion('0.1.0')).toBe(true);
    expect(isVersion('12.0.345')).toBe(true);
  });

  it('rejects other forms', () => {
    for (const value of ['', '1', '1.2', '1.2.3.4', '01.2.3', '1.2.3-beta', 'v1.2.3', ' 1.2.3']) {
      expect(isVersion(value), value).toBe(false);
    }
  });
});
