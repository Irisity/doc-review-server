import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readCursor, saveCursor } from './cursor';

let stateDir: string;

beforeEach(() => {
  stateDir = mkdtempSync(join(tmpdir(), 'doc-review-cursor-'));
});

afterEach(() => {
  rmSync(stateDir, { recursive: true, force: true });
});

describe('the saved cursor', () => {
  it('reads back the number saved for the review', () => {
    saveCursor(stateDir, 'r_abc', 41);
    saveCursor(stateDir, 'r_abc', 57);
    saveCursor(stateDir, 'r_other', 3);

    expect(readCursor(stateDir, 'r_abc')).toBe(57);
  });

  it('has no cursor for a review it never saved', () => {
    expect(readCursor(stateDir, 'r_abc')).toBeUndefined();
  });

  it('ignores a cursor file that holds no number', () => {
    mkdirSync(join(stateDir, 'cursors'));
    writeFileSync(join(stateDir, 'cursors', 'r_abc'), 'garbage\n');

    expect(readCursor(stateDir, 'r_abc')).toBeUndefined();
  });

  it('refuses an id that could name a file outside its folder', () => {
    expect(() => saveCursor(stateDir, 'r_../../x', 1)).toThrow('is not a review id');
  });
});
