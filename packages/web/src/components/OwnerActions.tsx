import { useState } from 'react';
import { usePopover } from '../hooks/usePopover';
import { closeReview, requestUpdate } from '../lib/api';
import type { PlannedChanges } from '../lib/comments';

interface Props {
  /** An open review. The server refuses an update of a closed one. */
  reviewId: string;
  fetchFn: typeof fetch;
  /** Shows a message about a request that failed, in the page's notice bar. */
  onNotice: (message: string) => void;
  /** Runs once the server has closed the review, so the page can read it again. */
  onClosed: () => void;
  /**
   * Runs once the server has taken an update request, so the page can show
   * UPDATE_REQUESTED_NOTICE and read the request's time. The button stays
   * off until the promise settles.
   */
  onRequested: () => Promise<void>;
  /**
   * The agent's planned changes that it hasn't published yet, or null while
   * the page can't tell. With none planned since the latest request, Update
   * the docs has nothing to ask for, so the button stays off.
   */
  plannedChanges: PlannedChanges | null;
}

/**
 * The owner browser's actions on the whole review: **Update the docs**, and
 * **Close review** in a ⋯ menu. The page shows them only to the review's
 * author, because the server refuses them from anyone else.
 */
/**
 * The notice after a successful Update the docs. The page keeps it while the
 * reader moves between the review's documents, and drops it once the agent's
 * first new revision arrives.
 */
export const UPDATE_REQUESTED_NOTICE =
  'The agent will update the documents and publish each one it changes.';

export function OwnerActions({
  reviewId,
  fetchFn,
  onNotice,
  onClosed,
  onRequested,
  plannedChanges,
}: Props) {
  const nothingNew = plannedChanges?.waiting === 0;
  const [updating, setUpdating] = useState(false);
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();

  async function update() {
    setUpdating(true);
    try {
      await requestUpdate(reviewId, fetchFn);
      await onRequested();
    } catch (error) {
      onNotice(`The update request failed. ${reason(error)}`);
    } finally {
      setUpdating(false);
    }
  }

  // Closing a closed review changes nothing, so a second click while the
  // first request runs does no harm.
  async function close() {
    setOpen(false);
    try {
      await closeReview(reviewId, fetchFn);
      onClosed();
    } catch (error) {
      onNotice(`The review couldn't be closed. ${reason(error)}`);
    }
  }

  return (
    <>
      <button
        type="button"
        disabled={updating || nothingNew}
        title={updateTitle(plannedChanges)}
        onClick={() => void update()}
        className="px-3 py-[7px] rounded-md bg-primary text-white font-semibold disabled:opacity-60"
      >
        Update the docs
      </button>
      <div ref={ref} className="relative">
        <button
          type="button"
          aria-label="Show more actions"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className={`flex items-center justify-center w-[34px] h-[34px] rounded-md border text-ink-2 ${
            open ? 'border-accent-line bg-accent-soft' : 'border-line-input bg-surface'
          }`}
        >
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
            <circle cx="5" cy="12" r="2" />
            <circle cx="12" cy="12" r="2" />
            <circle cx="19" cy="12" r="2" />
          </svg>
        </button>
        {open && (
          <div className="absolute right-0 top-[calc(100%+8px)] z-20 min-w-44 p-1 rounded-[10px] border border-line bg-surface shadow-[var(--pop-shadow)]">
            <button
              type="button"
              onClick={() => void close()}
              className="w-full px-3 py-2 rounded-md text-left hover:bg-accent-soft"
            >
              Close review
            </button>
          </div>
        )}
      </div>
    </>
  );
}

function updateTitle(planned: PlannedChanges | null): string {
  if (!planned) return 'Ask the agent to make the changes it planned.';
  const { waiting, requested } = planned;
  if (waiting > 0) return `The agent plans ${waiting} ${waiting === 1 ? 'change' : 'changes'}.`;
  if (requested > 0) {
    return 'The agent is making the changes you asked for. A reply that plans another change turns the button on again.';
  }
  return 'The agent plans no change yet. Once a reply plans one, you can ask for the update.';
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
