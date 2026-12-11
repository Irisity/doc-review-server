import { describe, expect, it } from 'vitest';
import { checkDiff } from './diff-check';
import { formatFor } from '../src/formats';
import { CORPUS, MADE_UP_DOCUMENTS, NO_CORPUS, readPairs } from './documents';

// The diff between two revisions must account for every word that changed,
// or a reader misses a change. These tests run the diff over pairs of
// versions of real and made-up documents, and check that the words it marks
// as removed and added are exactly the words that differ.

describe('the diff on the made-up pairs', () => {
  it.each(readPairs(MADE_UP_DOCUMENTS).map((pair) => [pair.name, pair] as const))(
    '%s accounts for every changed word',
    (_name, pair) => {
      expect(checkDiff(pair.before, pair.after, formatFor(pair.extension))).toEqual([]);
    },
  );
});

describe.skipIf(!CORPUS)(
  `the diff on the corpus${CORPUS ? '' : ` (skipped: ${NO_CORPUS})`}`,
  () => {
    it('accounts for every changed word of every pair', () => {
      const pairs = readPairs(CORPUS!);
      const failures = pairs
        .map((pair) => ({
          name: pair.name,
          problems: checkDiff(pair.before, pair.after, formatFor(pair.extension)),
        }))
        .filter((result) => result.problems.length > 0);
      console.info(`diff corpus: ${pairs.length} pairs, ${failures.length} with problems`);
      expect(pairs.length).toBeGreaterThan(0);
      expect(failures).toEqual([]);
    }, 300_000);
  },
);
