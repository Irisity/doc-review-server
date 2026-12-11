import { diffRevisions, markdownFormat, type FormatPlugin } from '../src/index';
import { tokenize } from '../src/diff/word-diff';

/**
 * The words of `text` that aren't whitespace, counted. Two texts hold the
 * same words when their counts match, whatever their order.
 */
function wordCounts(texts: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const text of texts) {
    for (const { text: word } of tokenize(text)) {
      if (/^\s/.test(word)) continue;
      counts.set(word, (counts.get(word) ?? 0) + 1);
    }
  }
  return counts;
}

function subtract(from: Map<string, number>, words: Map<string, number>): Map<string, number> {
  const result = new Map(from);
  for (const [word, count] of words) result.set(word, (result.get(word) ?? 0) - count);
  for (const [word, count] of result) if (count === 0) result.delete(word);
  return result;
}

function sameCounts(a: Map<string, number>, b: Map<string, number>): boolean {
  return a.size === b.size && [...a].every(([word, count]) => b.get(word) === count);
}

/**
 * What is wrong with the diff from `before` to `after`, or an empty list
 * when nothing is. The diff must account for every word: the older text
 * without the removed words must hold the same words as the newer text
 * without the added ones. Its marks must also lie inside the newer text, and
 * the added text must not overlap.
 */
export function checkDiff(
  before: string,
  after: string,
  format: FormatPlugin = markdownFormat,
): string[] {
  const older = { source: before, ...format.render(before) };
  const newer = { source: after, ...format.render(after) };
  const diff = diffRevisions(older, newer);
  const problems: string[] = [];
  const length = diff.text.length;

  const added = [
    ...diff.inserted.map((m) => diff.text.slice(m.start, m.end)),
    ...diff.addedUnits.map(({ unit }) => {
      const { start, end } = newer.units[unit];
      return diff.text.slice(start, end);
    }),
  ];
  const removed = [...diff.deleted.map((m) => m.text), ...diff.removedUnits.map((m) => m.text)];
  const kept = subtract(wordCounts([diff.text]), wordCounts(added));
  const keptBefore = subtract(wordCounts([older.rendered.text]), wordCounts(removed));
  if (!sameCounts(kept, keptBefore)) {
    const missing = [...subtract(keptBefore, kept)].slice(0, 8);
    problems.push(`the marks miss words: ${JSON.stringify(missing)}`);
  }

  // An added block may hold no text, such as a rule or an image, but added words always do.
  const ranges = [
    ...diff.inserted.map((m) => ({ ...m, empty: false })),
    ...diff.addedUnits.map(({ unit }) => ({ ...newer.units[unit], empty: true })),
  ].sort((a, b) => a.start - b.start);
  ranges.forEach((range, i) => {
    if (range.start < 0 || range.end > length || range.start > range.end) {
      problems.push(`an added range ${range.start}-${range.end} lies outside the text`);
    }
    if (range.start === range.end && !range.empty) {
      problems.push(`added words at ${range.start} hold no text`);
    }
    if (i > 0 && range.start < ranges[i - 1].end) {
      problems.push(`added ranges overlap at ${range.start}`);
    }
  });
  for (const mark of diff.deleted) {
    if (mark.at < 0 || mark.at > length) problems.push(`removed text sits outside at ${mark.at}`);
  }
  for (const mark of diff.removedUnits) {
    if (mark.before < 0 || mark.before > newer.units.length) {
      problems.push(`a removed block goes before unit ${mark.before}`);
    }
  }
  return problems;
}
