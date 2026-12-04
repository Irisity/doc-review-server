import type { SourceSpan } from '../format';
import { computeDiff } from '../diff/line-diff';

/**
 * One changed region between two revisions' sources, as half-open character
 * ranges. An insertion has an empty old range, and a deletion an empty new
 * range. Each range covers whole lines, with their line breaks.
 */
export interface SourceChange {
  oldStart: number;
  oldEnd: number;
  newStart: number;
  newEnd: number;
}

/** The changed regions between two sources, in source order, from a line diff. */
export function sourceChanges(oldSource: string, newSource: string): SourceChange[] {
  if (oldSource === newSource) return [];
  const oldStarts = lineStarts(oldSource);
  const newStarts = lineStarts(newSource);
  const changes: SourceChange[] = [];
  // The next old and new line, counted from 1, that the diff hasn't passed yet.
  let oldLine = 1;
  let newLine = 1;
  let open: { oldLine: number; newLine: number } | null = null;
  const close = () => {
    if (!open) return;
    changes.push({
      oldStart: oldStarts[open.oldLine - 1],
      oldEnd: oldStarts[oldLine - 1],
      newStart: newStarts[open.newLine - 1],
      newEnd: newStarts[newLine - 1],
    });
    open = null;
  };
  for (const line of computeDiff(oldSource, newSource)) {
    if (line.type === 'same') {
      close();
      oldLine++;
      newLine++;
      continue;
    }
    open ??= { oldLine, newLine };
    if (line.type === 'removed') oldLine++;
    else newLine++;
  }
  close();
  return changes;
}

/**
 * The offset where each line starts, counted from line 1, followed by the
 * source's length plus one. The extra entry stands for the start of a line
 * after the last, so a change that runs to the end of the source ends past
 * every character.
 */
function lineStarts(source: string): number[] {
  const starts = [0];
  for (let i = source.indexOf('\n'); i !== -1; i = source.indexOf('\n', i + 1)) starts.push(i + 1);
  starts.push(source.length + 1);
  return starts.map((start) => Math.min(start, source.length));
}

/**
 * Where `span` lies in the new source, or null when a change touches it. A
 * change touches a span when it removes or replaces a character of the span,
 * or inserts lines inside it. Lines inserted right before or right after the
 * span leave it alone.
 *
 * `changes` must come from `sourceChanges` for the span's source.
 */
export function carrySpan(changes: readonly SourceChange[], span: SourceSpan): SourceSpan | null {
  let shift = 0;
  for (const change of changes) {
    const insertion = change.oldStart === change.oldEnd;
    if (insertion) {
      if (change.oldStart > span.start && change.oldStart < span.end) return null;
      if (change.oldStart > span.start) break;
    } else {
      if (change.oldStart < span.end && change.oldEnd > span.start) return null;
      if (change.oldStart >= span.end) break;
    }
    shift += change.newEnd - change.newStart - (change.oldEnd - change.oldStart);
  }
  return { start: span.start + shift, end: span.end + shift };
}

/**
 * Where an old source offset lands in the new source. An offset inside a
 * changed region lands at the start of what replaced it.
 */
export function mapOffset(changes: readonly SourceChange[], offset: number): number {
  let shift = 0;
  for (const change of changes) {
    if (change.oldStart > offset) break;
    if (offset < change.oldEnd) return change.newStart;
    shift += change.newEnd - change.newStart - (change.oldEnd - change.oldStart);
  }
  return offset + shift;
}
