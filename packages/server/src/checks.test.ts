import { describe, expect, it } from 'vitest';
import { normalizeHostname } from './checks';

describe('normalizeHostname', () => {
  it('drops the port and lowercases the name', () => {
    expect(normalizeHostname('LOCALHOST:6380')).toBe('localhost');
  });

  it('unwraps a bracketed IPv6 literal', () => {
    expect(normalizeHostname('[::1]:6380')).toBe('::1');
  });

  it('drops the trailing dot of an absolute name', () => {
    expect(normalizeHostname('localhost.')).toBe('localhost');
  });

  it('takes the host from a whole URL, ignoring user info and path', () => {
    expect(normalizeHostname('https://user@evil.example:443/localhost')).toBe('evil.example');
    expect(normalizeHostname('https://evil.example/localhost')).toBe('evil.example');
    expect(normalizeHostname('https://evil.example/a@localhost')).toBe('evil.example');
  });
});
