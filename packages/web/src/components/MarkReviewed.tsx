import { useState } from 'react';

interface Props {
  /** The revision the reader is reading, which the click records. */
  revision: number;
  /** Whether the reader's checkpoint already covers `revision`. */
  reviewed: boolean;
  /** A closed review takes no checkpoints. */
  readOnly: boolean;
  /** Rejects with an error whose message the button shows. */
  onMark: (revision: number) => Promise<void>;
}

/**
 * **Mark as reviewed** for the document in view. It records the revision the
 * reader is reading, and it shows as already done on any revision at or
 * before the reader's checkpoint, because a checkpoint only moves forward.
 */
export function MarkReviewed({ revision, reviewed, readOnly, onMark }: Props) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mark = async () => {
    setSending(true);
    setError(null);
    try {
      await onMark(revision);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  };

  return (
    // A fixed width, so the bar keeps its shape when the button turns into the status.
    <span className="relative flex">
      {reviewed ? (
        <span
          role="status"
          title="You marked this revision, or a newer one, as reviewed."
          className="flex w-[10.5rem] items-center justify-center gap-1.5 px-3 py-1.5 rounded-md border border-line-input bg-open-bg text-open-ink font-semibold whitespace-nowrap"
        >
          <svg
            aria-hidden="true"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M5 12l5 5L20 7" />
          </svg>
          Reviewed
        </span>
      ) : (
        <button
          type="button"
          disabled={readOnly || sending}
          title={`Records that you finished revision ${revision}, and tells the agent.`}
          onClick={() => void mark()}
          className="w-[10.5rem] px-3 py-1.5 rounded-md border border-line-input bg-grey-bg text-ink font-semibold whitespace-nowrap enabled:hover:bg-grey-bg-hover disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Mark as reviewed
        </button>
      )}
      {error && (
        // Below the button, so a failed click doesn't move the bar either.
        <span
          role="alert"
          className="absolute top-full right-0 z-10 mt-1 w-max max-w-[24rem] px-2.5 py-1.5 rounded-md border border-notice-line bg-notice-bg text-notice-ink text-[13px]"
        >
          {error}
        </span>
      )}
    </span>
  );
}
