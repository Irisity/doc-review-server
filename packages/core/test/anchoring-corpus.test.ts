import { describe, expect, it } from 'vitest';
import { addResults, checkPair, emptyResult, type CheckResult } from './anchoring-check';
import { formatFor } from '../src/formats';
import { CORPUS, MADE_UP_DOCUMENTS, NO_CORPUS, readPairs } from './documents';

// The anchoring corpus test the design's Testing section describes. It fails
// on any comment that re-anchoring places on wrong text, as git's diff of
// each pair judges it. Orphaned comments don't fail it, because an orphaned
// comment misleads nobody.

function report(label: string, result: CheckResult): void {
  const { wrong, ...counts } = result;
  console.info(`${label}: ${JSON.stringify(counts)}, ${wrong.length} wrong`);
}

describe('anchoring on the made-up pairs', () => {
  const pairs = readPairs(MADE_UP_DOCUMENTS);

  it.each(pairs.map((pair) => [pair.name, pair] as const))(
    '%s places no comment on wrong text',
    (name, pair) => {
      const result = checkPair(name, pair.before, pair.after, undefined, formatFor(pair.extension));
      expect(result.wrong).toEqual([]);
      expect(result.anchors).toBeGreaterThan(0);
    },
  );

  it('re-anchors some comments onto rewritten text and orphans others', () => {
    const total = emptyResult();
    for (const pair of pairs)
      addResults(
        total,
        checkPair(pair.name, pair.before, pair.after, undefined, formatFor(pair.extension)),
      );
    report('made-up pairs', total);
    expect(total.moved).toBeGreaterThan(0);
    expect(total.orphaned).toBeGreaterThan(0);
  });
});

describe.skipIf(!CORPUS)(
  `anchoring on the corpus${CORPUS ? '' : ` (skipped: ${NO_CORPUS})`}`,
  () => {
    it('places no comment on wrong text', () => {
      const pairs = readPairs(CORPUS!);
      const total = emptyResult();
      for (const pair of pairs)
        addResults(
          total,
          checkPair(pair.name, pair.before, pair.after, undefined, formatFor(pair.extension)),
        );
      report(`corpus, ${pairs.length} pairs`, total);
      expect(pairs.length).toBeGreaterThan(0);
      expect(total.wrong).toEqual([]);
    }, 300_000);
  },
);
