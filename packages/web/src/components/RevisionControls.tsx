import type { RevisionSummary } from '../lib/api';
import type { Comparison } from '../lib/checkpoints';
import { RevisionPicker } from './RevisionPicker';

interface PickerProps {
  /** The document's revisions, oldest first. */
  revisions: RevisionSummary[];
  /** The revision in view, or the newer side of the diff in view. */
  reading: number;
  /** The diff in view, or null when the page shows one revision in full. */
  comparison: Comparison | null;
  now: Date;
  /** Show one revision in full. */
  onRead: (revision: number) => void;
  /** Show a diff. */
  onCompare: (comparison: Comparison) => void;
}

/**
 * The revision picker. In the diff, it becomes two pickers, read as
 * "Compare [older] with [newer]", and the older side can't be set at or
 * after the newer side.
 */
export function RevisionControls({
  revisions,
  reading,
  comparison,
  now,
  onRead,
  onCompare,
}: PickerProps) {
  if (!comparison) {
    // A long change note gets cut short, so it never wraps the bar onto a second line.
    return (
      <div className="min-w-0 max-w-[26rem]">
        <RevisionPicker revisions={revisions} current={reading} now={now} onPick={onRead} />
      </div>
    );
  }
  return (
    // A narrow window wraps the newer side under the older one.
    <div
      role="group"
      aria-label="Revisions compared"
      className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-2.5"
    >
      <span className="flex min-w-0 items-center gap-2">
        <span>Compare</span>
        <RevisionPicker
          revisions={revisions}
          current={comparison.from}
          now={now}
          side="Older revision"
          unavailable={(n) => n >= comparison.to}
          onPick={(from) => onCompare({ from, to: comparison.to })}
        />
      </span>
      <span className="flex min-w-0 items-center gap-2">
        <span>with</span>
        <RevisionPicker
          revisions={revisions}
          current={comparison.to}
          now={now}
          side="Newer revision"
          unavailable={(n) => n <= 1}
          // Picking a newer side at or before the older one moves the older side back.
          onPick={(to) => onCompare({ from: Math.min(comparison.from, to - 1), to })}
        />
      </span>
    </div>
  );
}

interface SwitchProps {
  /** Whether the page shows a diff. */
  on: boolean;
  /** The number of revisions the document has. With one, there is nothing to compare. */
  revisionCount: number;
  /** Turn the diff on, or off when it is on. */
  onToggle: () => void;
}

/** The switch between the full document and the diff. */
export function DiffSwitch({ on, revisionCount, onToggle }: SwitchProps) {
  const single = revisionCount < 2;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={single}
      title={
        single
          ? 'This document has only one revision, so there is nothing to compare yet.'
          : undefined
      }
      onClick={onToggle}
      className="flex items-center gap-2 px-2.5 py-1.5 rounded-md border border-line-input bg-surface whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed"
    >
      <span
        aria-hidden="true"
        className={`relative w-7 h-4 rounded-full transition-colors ${on ? 'bg-primary' : 'bg-line-input'}`}
      >
        <span
          className={`absolute top-0.5 w-3 h-3 rounded-full bg-surface transition-[left] ${
            on ? 'left-3.5' : 'left-0.5'
          }`}
        />
      </span>
      Show changes
    </button>
  );
}
