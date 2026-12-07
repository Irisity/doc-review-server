import type { DiffUnit, RenderedText } from '../format';
import { computeDiff, type DiffLine } from './line-diff';
import { diffWords, type Token } from './word-diff';

/** A revision as the diff reads it: its stored text, its rendered text and its units. */
export interface DiffInput {
  source: string;
  rendered: RenderedText;
  units: readonly DiffUnit[];
}

/** Text that the newer revision added, as a range of its rendered text. */
export interface InsertedText {
  start: number;
  end: number;
  /** The change it belongs to, counted from 0 in reading order. */
  change: number;
}

/** Text that the newer revision removed, shown struck through at an offset of its rendered text. */
export interface DeletedText {
  /** Where the removed text goes in the newer revision's rendered text. */
  at: number;
  /** The removed text, as the older revision rendered it, without line breaks at its ends. */
  text: string;
  /**
   * Whether the removed text filled whole lines of the older rendered text,
   * such as a list item. The page then shows it on a line of its own, after
   * the line that `at` ends. Removed lines of a code block keep their line
   * break in `text` and are not blocks.
   */
  block: boolean;
  change: number;
}

/** A unit of the newer revision that is new as a whole. */
export interface AddedUnit {
  /** The unit's index in the newer revision's units. */
  unit: number;
  change: number;
}

/** A run of the older revision's units that is gone as a whole. */
export interface RemovedUnits {
  /**
   * The index of the newer revision's unit that the run goes before, or the
   * number of units when it goes after the last one.
   */
  before: number;
  /** The run's source in the older revision, which renders on its own. */
  source: string;
  /** The run's rendered text in the older revision. */
  text: string;
  change: number;
}

/** What changed from an older revision to a newer one, placed on the newer revision's rendered text. */
export interface RevisionDiff {
  /** The newer revision's rendered text, which every offset refers to. */
  text: string;
  /** How many changes the diff holds. Marks with no unchanged words between them form one change. */
  changes: number;
  inserted: InsertedText[];
  deleted: DeletedText[];
  addedUnits: AddedUnit[];
  removedUnits: RemovedUnits[];
}

type Unmarked<T> = Omit<T, 'change'>;

/** The marks of a diff before they are numbered into changes. */
interface Marks {
  inserted: Unmarked<InsertedText>[];
  deleted: Unmarked<DeletedText>[];
  addedUnits: Unmarked<AddedUnit>[];
  removedUnits: Unmarked<RemovedUnits>[];
}

/** A unit's place in the line diff: the first and last positions its source lines take. */
interface UnitRange {
  from: number;
  to: number;
}

/** The start offset of each line of `text`, the first line at index 0. */
function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  return starts;
}

/** The line, numbered from 1, that holds `offset`, given the text's line starts. */
function lineAt(starts: readonly number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (starts[middle] <= offset) low = middle;
    else high = middle - 1;
  }
  return low + 1;
}

/** Where each unit's source lines sit in the line diff. */
function unitRanges(
  source: string,
  units: readonly DiffUnit[],
  lines: readonly DiffLine[],
  side: 'oldLineNo' | 'newLineNo',
): UnitRange[] {
  const positionOfLine: number[] = [];
  lines.forEach((line, position) => {
    const number = line[side];
    if (number !== undefined) positionOfLine[number] = position;
  });
  const starts = lineStarts(source);
  return units.map((unit) => {
    const first = lineAt(starts, unit.span.start);
    const last = lineAt(starts, Math.max(unit.span.start, unit.span.end - 1));
    return { from: positionOfLine[first], to: positionOfLine[last] };
  });
}

/**
 * The stretches of the line diff that changed, each grown to cover every
 * unit it touches on either side. Outside them, both revisions have the same
 * units with the same source.
 */
function changedRegions(
  lines: readonly DiffLine[],
  oldRanges: readonly UnitRange[],
  newRanges: readonly UnitRange[],
): UnitRange[] {
  const regions: UnitRange[] = [];
  const grow = (region: UnitRange) => {
    let grew = true;
    while (grew) {
      grew = false;
      for (const range of [...oldRanges, ...newRanges]) {
        if (range.to < region.from || range.from > region.to) continue;
        if (range.from < region.from || range.to > region.to) {
          region.from = Math.min(region.from, range.from);
          region.to = Math.max(region.to, range.to);
          grew = true;
        }
      }
    }
  };
  for (let position = 0; position < lines.length; position++) {
    if (lines[position].type === 'same') continue;
    const region = { from: position, to: position };
    while (region.to + 1 < lines.length && lines[region.to + 1].type !== 'same') region.to++;
    grow(region);
    // A unit can reach back into the region before, which then takes this one in.
    let previous = regions.at(-1);
    while (previous && previous.to >= region.from) {
      region.from = Math.min(region.from, previous.from);
      region.to = Math.max(region.to, previous.to);
      regions.pop();
      grow(region);
      previous = regions.at(-1);
    }
    regions.push(region);
    position = region.to;
  }
  return regions;
}

/** The indexes of the units whose range lies in `region`. */
function unitsIn(ranges: readonly UnitRange[], region: UnitRange): number[] {
  const indexes: number[] = [];
  ranges.forEach((range, index) => {
    if (range.from >= region.from && range.to <= region.to) indexes.push(index);
  });
  return indexes;
}

function isSpace(token: Token): boolean {
  return /^\s/.test(token.text);
}

/** A tiny union-find over the units of one region. */
class Groups {
  private readonly parent: number[];

  constructor(size: number) {
    this.parent = Array.from({ length: size }, (_, i) => i);
  }

  find(i: number): number {
    while (this.parent[i] !== i) {
      this.parent[i] = this.parent[this.parent[i]];
      i = this.parent[i];
    }
    return i;
  }

  join(a: number, b: number): void {
    this.parent[this.find(a)] = this.find(b);
  }
}

/**
 * Diff one changed region, whose units on each side are given by index, and
 * add its marks to `marks`. `after` is the index of the first newer unit
 * after the region.
 */
function diffRegion(
  older: DiffInput,
  newer: DiffInput,
  oldIndexes: readonly number[],
  newIndexes: readonly number[],
  after: number,
  marks: Marks,
): void {
  const oldUnits = oldIndexes.map((i) => older.units[i]);
  const newUnits = newIndexes.map((i) => newer.units[i]);
  const removeAll = (before: number) => removeRuns(older, oldIndexes, () => before, marks);
  const addAll = () => newIndexes.forEach((unit) => marks.addedUnits.push({ unit }));

  if (oldUnits.length === 0 || newUnits.length === 0) {
    removeAll(newIndexes[0] ?? after);
    addAll();
    return;
  }

  const oldBase = oldUnits[0].start;
  const newBase = newUnits[0].start;
  const oldText = older.rendered.text.slice(oldBase, oldUnits.at(-1)!.end);
  const newText = newer.rendered.text.slice(newBase, newUnits.at(-1)!.end);
  const edits = diffWords(oldText, newText);
  if (!edits) {
    removeAll(newIndexes[0]);
    addAll();
    return;
  }

  // Which unit of the region holds a token, by position in the region's list, or -1 in a gap.
  const holder = (units: readonly DiffUnit[], base: number) => (token: Token) =>
    units.findIndex((u) => token.start + base >= u.start && token.start + base < u.end);
  const oldHolder = holder(oldUnits, oldBase);
  const newHolder = holder(newUnits, newBase);

  // Units that share a kept word belong to one group. Old units come first in the union-find.
  const groups = new Groups(oldUnits.length + newUnits.length);
  const matched = new Set<number>();
  for (const edit of edits) {
    if (edit.type !== 'same') continue;
    edit.old.forEach((token, i) => {
      if (isSpace(token)) return;
      const o = oldHolder(token);
      const n = newHolder(edit.new[i]);
      if (o < 0 || n < 0) return;
      groups.join(o, oldUnits.length + n);
      matched.add(o).add(oldUnits.length + n);
    });
  }

  // How each group compares: by words, by lines, or as removed and added blocks.
  const modeOf = new Map<number, 'words' | 'lines' | 'whole'>();
  const members = new Map<number, { old: number[]; new: number[] }>();
  for (let i = 0; i < oldUnits.length + newUnits.length; i++) {
    if (!matched.has(i)) continue;
    const root = groups.find(i);
    const entry = members.get(root) ?? { old: [], new: [] };
    if (i < oldUnits.length) entry.old.push(i);
    else entry.new.push(i - oldUnits.length);
    members.set(root, entry);
  }
  for (const [root, entry] of members) {
    const olds = entry.old.map((i) => oldUnits[i]);
    const news = entry.new.map((i) => newUnits[i]);
    const kinds = (units: DiffUnit[]) => [...new Set(units.map((u) => u.kind))].sort().join(' ');
    const all = [...olds, ...news];
    if (all.every((u) => u.compare === 'words') && kinds(olds) === kinds(news)) {
      modeOf.set(root, 'words');
    } else if (
      olds.length === 1 &&
      news.length === 1 &&
      olds[0].compare === 'lines' &&
      news[0].compare === 'lines' &&
      olds[0].kind === news[0].kind
    ) {
      modeOf.set(root, 'lines');
    } else {
      modeOf.set(root, 'whole');
    }
  }
  const oldMode = (o: number) => (matched.has(o) ? modeOf.get(groups.find(o))! : 'whole');
  const newMode = (n: number) =>
    matched.has(oldUnits.length + n) ? modeOf.get(groups.find(oldUnits.length + n))! : 'whole';
  /** The newer units in the same group as older unit `o`. */
  const partners = (o: number) =>
    newUnits.filter(
      (_, n) =>
        matched.has(oldUnits.length + n) && groups.find(oldUnits.length + n) === groups.find(o),
    );

  // Words: walk the edits once, keeping the newer text's position. Each
  // older unit also learns where its text would sit in the newer text.
  const newPositionOfOld: number[] = [];
  const passOld = (oldStart: number, position: number) => {
    while (
      newPositionOfOld.length < oldUnits.length &&
      oldUnits[newPositionOfOld.length].start - oldBase <= oldStart
    ) {
      newPositionOfOld.push(newBase + position);
    }
  };
  let newPosition = 0;
  for (const edit of edits) {
    if (edit.type === 'same') {
      edit.old.forEach((token, i) => passOld(token.start, edit.new[i].start));
    } else if (edit.type === 'removed') {
      for (const token of edit.old) passOld(token.start, newPosition);
      for (const run of runsByUnit(edit.old, oldHolder)) {
        if (run.unit < 0 || oldMode(run.unit) !== 'words') continue;
        if (run.tokens.every(isSpace)) continue;
        marks.deleted.push(
          removedWords(oldText, unitIn(oldUnits[run.unit], oldBase), run.tokens, {
            text: newer.rendered.text,
            at: newBase + newPosition,
            units: partners(run.unit),
          }),
        );
      }
    } else {
      for (const run of runsByUnit(edit.new, newHolder)) {
        if (run.unit < 0 || newMode(run.unit) !== 'words') continue;
        const trimmed = trimSpace(run.tokens);
        if (trimmed.length === 0) continue;
        marks.inserted.push({
          start: newBase + trimmed[0].start,
          end: newBase + trimmed.at(-1)!.start + trimmed.at(-1)!.text.length,
        });
      }
    }
    const lastNew = edit.new.at(-1);
    if (lastNew) newPosition = lastNew.start + lastNew.text.length;
  }
  passOld(Infinity, newPosition);

  // Lines: diff each pair of code blocks line by line.
  for (const [root, entry] of members) {
    if (modeOf.get(root) === 'lines') {
      diffLines(older, newer, oldUnits[entry.old[0]], newUnits[entry.new[0]], marks);
    }
  }

  // Whole blocks: each newer unit outside a group of words or lines is new, and
  // each such older unit is gone, placed where its text would have been.
  newIndexes.forEach((unit, n) => {
    if (newMode(n) === 'whole') marks.addedUnits.push({ unit });
  });
  const goneOld = oldIndexes.filter((_, o) => oldMode(o) === 'whole');
  removeRuns(
    older,
    goneOld,
    (index) => {
      const at = newPositionOfOld[oldIndexes.indexOf(index)];
      const next = newIndexes.find((i) => newer.units[i].start >= at);
      return next ?? after;
    },
    marks,
  );
}

/** Split tokens into runs that sit in the same unit, as `holder` says. */
function runsByUnit(
  tokens: readonly Token[],
  holder: (token: Token) => number,
): { unit: number; tokens: Token[] }[] {
  const runs: { unit: number; tokens: Token[] }[] = [];
  for (const token of tokens) {
    const unit = holder(token);
    const last = runs.at(-1);
    if (last && last.unit === unit) last.tokens.push(token);
    else runs.push({ unit, tokens: [token] });
  }
  return runs;
}

function trimSpace(tokens: readonly Token[]): Token[] {
  let start = 0;
  let end = tokens.length;
  while (start < end && isSpace(tokens[start])) start++;
  while (end > start && isSpace(tokens[end - 1])) end--;
  return tokens.slice(start, end);
}

/** Where `unit` lies in a region's text that starts at `base` of the rendered text. */
function unitIn(unit: DiffUnit, base: number): { start: number; end: number } {
  return { start: unit.start - base, end: unit.end - base };
}

/** Whether `text` is whitespace that holds a line break. */
const LINE_BREAK = /^\s*\n\s*$/;

/**
 * The mark of a run of removed words, where `tokens` lie in `oldText` and
 * their unit takes up `unit` of it. `newer` gives the newer rendered text, the
 * position the word diff found, and the newer units that took over the run's
 * unit.
 */
function removedWords(
  oldText: string,
  unit: { start: number; end: number },
  tokens: readonly Token[],
  newer: { text: string; at: number; units: readonly DiffUnit[] },
): Unmarked<DeletedText> {
  let first = 0;
  let last = tokens.length - 1;
  while (LINE_BREAK.test(tokens[first].text)) first++;
  while (LINE_BREAK.test(tokens[last].text)) last--;
  const start = tokens[first].start;
  const end = tokens[last].start + tokens[last].text.length;
  const before = oldText.slice(unit.start, start);
  const after = oldText.slice(end, unit.end);
  const block =
    (before.trim() === '' || /\n\s*$/.test(before)) &&
    (after.trim() === '' || /^\s*\n/.test(after));
  let at = clamp(newer.at, newer.units);
  if (block) {
    // A removed line shows after the line before it, so a removed list item
    // sits under the item it followed.
    const space = /\s*$/.exec(newer.text.slice(0, at))![0];
    if (space.includes('\n')) at = clamp(at - space.length, newer.units);
  }
  return { at, text: oldText.slice(start, end), block };
}

/**
 * Keep a removed text's position inside the newer units that took over its
 * unit, so words removed at the end of a paragraph never show at the start
 * of the next one.
 */
function clamp(at: number, units: readonly DiffUnit[]): number {
  if (units.length === 0 || units.some((u) => at >= u.start && at <= u.end)) return at;
  let best = units[0].start;
  for (const unit of units) {
    for (const edge of [unit.start, unit.end]) {
      if (Math.abs(edge - at) < Math.abs(best - at)) best = edge;
    }
  }
  return best;
}

/** Add the marks of two versions of a block that compares by lines, such as a code block. */
function diffLines(
  older: DiffInput,
  newer: DiffInput,
  oldUnit: DiffUnit,
  newUnit: DiffUnit,
  marks: Marks,
): void {
  const oldText = older.rendered.text.slice(oldUnit.start, oldUnit.end);
  const newText = newer.rendered.text.slice(newUnit.start, newUnit.end);
  const newStarts = lineStarts(newText);
  const lineStart = (number: number) => newUnit.start + (newStarts[number - 1] ?? newText.length);
  // Where the next line of the newer text starts, as the walk goes.
  let next = 1;
  for (const line of computeDiff(oldText, newText)) {
    if (line.type === 'removed') {
      if (line.text.trim() !== '') {
        marks.deleted.push({ at: lineStart(next), text: `${line.text}\n`, block: false });
      }
      continue;
    }
    next = line.newLineNo! + 1;
    if (line.type === 'added' && line.text.trim() !== '') {
      const start = lineStart(line.newLineNo!);
      marks.inserted.push({ start, end: start + line.text.length });
    }
  }
}

/**
 * Add the given older units as removed runs. Consecutive units that go
 * before the same newer unit form one run.
 */
function removeRuns(
  older: DiffInput,
  indexes: readonly number[],
  beforeOf: (index: number) => number,
  marks: Marks,
): void {
  let run: { first: number; last: number; before: number } | null = null;
  const flush = () => {
    if (!run) return;
    const first = older.units[run.first];
    const last = older.units[run.last];
    marks.removedUnits.push({
      before: run.before,
      source: older.source.slice(first.span.start, last.span.end),
      text: older.rendered.text.slice(first.start, last.end),
    });
    run = null;
  };
  for (const index of indexes) {
    const before = beforeOf(index);
    if (run && run.last === index - 1 && run.before === before) {
      run.last = index;
      continue;
    }
    flush();
    run = { first: index, last: index, before };
  }
  flush();
}

/**
 * Number the marks into changes in reading order. Marks with only
 * whitespace of the newer text between them belong to one change.
 */
function numberChanges(newer: DiffInput, marks: Marks): RevisionDiff {
  const text = newer.rendered.text;
  const unitStart = (index: number) => newer.units[index]?.start ?? text.length;
  type Placed = { start: number; end: number; order: number; set: (change: number) => void };
  const placed: Placed[] = [];
  const result: RevisionDiff = {
    text,
    changes: 0,
    inserted: [],
    deleted: [],
    addedUnits: [],
    removedUnits: [],
  };
  // Within one position, removed text comes before added text.
  for (const mark of marks.removedUnits) {
    const at = unitStart(mark.before);
    placed.push({
      start: at,
      end: at,
      order: 0,
      set: (change) => result.removedUnits.push({ ...mark, change }),
    });
  }
  for (const mark of marks.deleted) {
    placed.push({
      start: mark.at,
      end: mark.at,
      order: 1,
      set: (change) => result.deleted.push({ ...mark, change }),
    });
  }
  for (const mark of marks.addedUnits) {
    const unit = newer.units[mark.unit];
    placed.push({
      start: unit.start,
      end: unit.end,
      order: 2,
      set: (change) => result.addedUnits.push({ ...mark, change }),
    });
  }
  for (const mark of marks.inserted) {
    placed.push({
      start: mark.start,
      end: mark.end,
      order: 3,
      set: (change) => result.inserted.push({ ...mark, change }),
    });
  }
  placed.sort((a, b) => a.start - b.start || a.order - b.order);
  let change = -1;
  let reach = 0;
  for (const mark of placed) {
    const between = text.slice(Math.min(reach, mark.start), mark.start);
    if (change < 0 || between.trim() !== '') change++;
    mark.set(change);
    reach = Math.max(reach, mark.end);
  }
  result.changes = change + 1;
  return result;
}

/**
 * The diff from `older` to `newer`, placed on the newer revision's rendered
 * text, as the design's word-level marking describes.
 *
 * 1. A line diff of the two sources finds the changed lines. Each stretch of
 *    changed lines grows to the whole units it touches, so the diff never
 *    splits a code block, a list or a table.
 * 2. Inside each stretch, a word diff compares the units' rendered text.
 *    Units that share kept words form a group. A group of units of the same
 *    kinds gets word marks, and a pair of code blocks gets line marks.
 * 3. Every other unit shows as a whole: a newer unit as added, and an older
 *    one as removed, placed where its text used to be.
 *
 * Both inputs must come from rendering their `source` with the same format.
 */
export function diffRevisions(older: DiffInput, newer: DiffInput): RevisionDiff {
  const lines = computeDiff(older.source, newer.source);
  const oldRanges = unitRanges(older.source, older.units, lines, 'oldLineNo');
  const newRanges = unitRanges(newer.source, newer.units, lines, 'newLineNo');
  const marks: Marks = { inserted: [], deleted: [], addedUnits: [], removedUnits: [] };
  for (const region of changedRegions(lines, oldRanges, newRanges)) {
    const oldIndexes = unitsIn(oldRanges, region);
    const newIndexes = unitsIn(newRanges, region);
    if (oldIndexes.length === 0 && newIndexes.length === 0) continue;
    const after = newRanges.findIndex((range) => range.from > region.to);
    diffRegion(older, newer, oldIndexes, newIndexes, after < 0 ? newer.units.length : after, marks);
  }
  return numberChanges(newer, marks);
}
