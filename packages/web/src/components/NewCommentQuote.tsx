import { useEffect, useState } from 'react';

interface Props {
  /** The text the reviewer selected for the new comment. */
  quote: string;
}

/** How long the button shows that it copied the quote. */
const COPIED_MS = 1500;

/**
 * The quote at the top of the form for a new comment, with a button that
 * copies it. The form takes the focus once it opens, and that empties the
 * reviewer's selection in the document, so Ctrl+C there copies nothing.
 *
 * The button shows while the pointer is over the quote, while the button has
 * the keyboard focus, and always on a touch screen, which has no hover.
 * `data-preserve-selection` keeps a click here from closing the form.
 */
export function NewCommentQuote({ quote }: Props) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');

  useEffect(() => {
    if (state !== 'copied') return;
    const timer = setTimeout(() => setState('idle'), COPIED_MS);
    return () => clearTimeout(timer);
  }, [state]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(quote);
      setState('copied');
    } catch {
      setState('failed');
    }
  };

  return (
    <div data-preserve-selection className="flex flex-col gap-1.5">
      <div className="group flex items-start gap-1.5">
        <blockquote className="m-0 flex-1 min-w-0 font-[family-name:var(--doc-font)] italic text-[13px] text-ink-2 break-words">
          {quote}
        </blockquote>
        <button
          type="button"
          aria-label={state === 'copied' ? 'Copied' : 'Copy quote'}
          title="Copy the selected text"
          onClick={() => void copy()}
          className={`flex shrink-0 items-center justify-center w-6 h-6 rounded-md text-muted hover:bg-grey-bg-hover hover:text-ink focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100 ${
            state === 'copied' ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <svg
            aria-hidden="true"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {state === 'copied' ? (
              <path d="M5 12l5 5L20 7" />
            ) : (
              <>
                <rect x="9" y="9" width="12" height="12" rx="2" />
                <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
              </>
            )}
          </svg>
        </button>
      </div>
      {state === 'failed' && (
        <p
          role="alert"
          className="m-0 px-2.5 py-2 rounded-md border border-notice-line bg-notice-bg text-notice-ink text-xs"
        >
          The browser did not let the page copy the quote. Select the quote and press Ctrl+C.
        </p>
      )}
    </div>
  );
}
