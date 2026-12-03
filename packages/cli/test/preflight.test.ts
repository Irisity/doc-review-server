import { describe, expect, it } from 'vitest';
import { unsupportedReason } from '../../../bin/preflight.mjs';

describe('unsupportedReason', () => {
  it('points a native Windows author to WSL', () => {
    expect(unsupportedReason('doc-review', 'win32', '22.22.3')).toContain('inside WSL');
  });

  it('asks for Node.js 22.13 or newer', () => {
    expect(unsupportedReason('doc-review', 'linux', '20.11.0')).toContain('Node.js 22.13 or newer');
  });

  it('refuses Node.js 22.12, where node:sqlite needs a flag', () => {
    expect(unsupportedReason('doc-review', 'linux', '22.12.0')).toContain('Node.js 22.13 or newer');
  });

  it('lets Linux and macOS run on Node.js 22.13 and newer', () => {
    expect(unsupportedReason('doc-review', 'linux', '22.13.0')).toBeNull();
    expect(unsupportedReason('doc-review-server', 'darwin', '24.1.0')).toBeNull();
  });
});
