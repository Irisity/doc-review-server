import { useState } from 'react';

interface Props {
  /** The threads in view whose planned change the agent has published. */
  threadIds: readonly string[];
  /** Rejects with an error whose message the button shows. */
  onResolve: (threadIds: readonly string[]) => Promise<void>;
}

/**
 * **Resolve changed** for the document in view. It resolves every thread
 * whose planned change the agent has published, as `changePublished` decides,
 * so the reviewer can tidy up after an update with one click. It shows only
 * while such threads exist.
 */
export function ResolveChanged({ threadIds, onResolve }: Props) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (threadIds.length === 0) return null;

  const resolve = async () => {
    setSending(true);
    setError(null);
    try {
      await onResolve(threadIds);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <span className="relative flex">
      <button
        type="button"
        disabled={sending}
        title="Resolves each open thread whose planned change the agent has published, unless someone replied after the agent."
        onClick={() => void resolve()}
        className="text-link underline disabled:opacity-40"
      >
        Resolve changed ({threadIds.length})
      </button>
      {error && (
        // Below the button, so a failed click doesn't move the bar.
        <span
          role="alert"
          className="absolute top-full right-0 z-20 mt-1 w-max max-w-[24rem] px-2.5 py-1.5 rounded-md border border-notice-line bg-notice-bg text-notice-ink text-[13px]"
        >
          {error}
        </span>
      )}
    </span>
  );
}
