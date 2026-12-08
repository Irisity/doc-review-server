import { usePopover } from '../hooks/usePopover';
import type { RevisionSummary } from '../lib/api';
import { formatRevisionTime } from '../lib/revision-time';

interface Props {
  /** The document's revisions, oldest first. */
  revisions: RevisionSummary[];
  /** The revision in view, or the side of a diff that this picker sets. */
  current: number;
  now: Date;
  onPick: (number: number) => void;
  /**
   * Which side of a diff the picker sets, such as "Older revision". A
   * picker in a diff names only the revision's number, without its note.
   */
  side?: string;
  /** Whether the reader may not pick a revision, such as one at or after a diff's newer side. */
  unavailable?: (number: number) => boolean;
}

/** The button that names the revision in view, with the list of all revisions under it. */
export function RevisionPicker({ revisions, current, now, onPick, side, unavailable }: Props) {
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  const shown = revisions.find((r) => r.number === current);
  const latest = revisions[revisions.length - 1]?.number;

  return (
    <div ref={ref} className="relative min-w-0">
      <button
        type="button"
        aria-expanded={open}
        aria-label={
          side
            ? `${side}: revision ${current}. Pick another revision`
            : `Revision ${current} of ${latest}. Pick another revision`
        }
        onClick={() => setOpen(!open)}
        className="flex items-center gap-2.5 max-w-full px-3 py-1.5 rounded-md border border-line-input bg-surface text-left"
      >
        <span className="font-semibold whitespace-nowrap">
          {side ? `Revision ${current}` : `Revision ${current} of ${latest}`}
        </span>
        {shown && (
          // A narrow window cuts the time short before the picker overflows.
          <span className="min-w-0 text-muted whitespace-nowrap truncate">
            {formatRevisionTime(shown.publishedAt, now)}
          </span>
        )}
        {!side && shown?.note && <span className="text-muted truncate">{shown.note}</span>}
        <svg
          aria-hidden="true"
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          className="flex-none"
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <ul
          aria-label="Revisions"
          className="absolute left-0 top-[calc(100%+6px)] z-20 w-[26rem] max-w-[90vw] max-h-[60vh] overflow-y-auto p-1.5 rounded-[10px] border border-line bg-surface shadow-[var(--pop-shadow)]"
        >
          {[...revisions].reverse().map((revision) => {
            const selected = revision.number === current;
            const blocked = unavailable?.(revision.number) ?? false;
            return (
              <li key={revision.number}>
                <button
                  type="button"
                  aria-current={selected ? 'true' : undefined}
                  disabled={blocked}
                  onClick={() => {
                    setOpen(false);
                    if (!selected) onPick(revision.number);
                  }}
                  className={`w-full flex flex-col gap-0.5 px-2.5 py-2 rounded-md text-left disabled:opacity-40 disabled:cursor-not-allowed ${
                    selected ? 'bg-accent-soft' : 'hover:bg-page-alt'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <span className="font-semibold">Revision {revision.number}</span>
                    <span className="text-muted">
                      {formatRevisionTime(revision.publishedAt, now)}
                    </span>
                    {revision.number === latest && (
                      <span className="ml-auto px-1.5 rounded-full bg-open-bg text-open-ink text-[11px] font-semibold">
                        Latest
                      </span>
                    )}
                  </span>
                  {revision.note && <span className="text-xs text-muted">{revision.note}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
