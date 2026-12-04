import type { Me } from '../lib/api';
import type { ThreadOnRevision } from '../lib/comments';
import { ThreadCard, type ThreadActions } from './ThreadCard';

interface Props {
  threads: readonly ThreadOnRevision[];
  activeThreadId: string | null;
  me: Me | null;
  readOnly: boolean;
  now: Date;
  actions: ThreadActions;
  onSelect: (threadId: string) => void;
}

/**
 * The threads whose text the revision in view no longer holds, listed under
 * the document with the quote each was first made on.
 */
export function OrphanedThreads({ threads, ...cardProps }: Props) {
  if (threads.length === 0) return null;
  return (
    <section
      aria-labelledby="doc-review:orphaned-heading"
      className="mt-12 pt-6 border-t border-line flex flex-col gap-3"
    >
      <h2 id="doc-review:orphaned-heading" className="m-0 text-sm font-semibold">
        Comments on text that this revision no longer has
      </h2>
      {threads.map(({ thread, anchor }) => (
        <ThreadCard
          key={thread.id}
          thread={thread}
          anchor={anchor}
          active={thread.id === cardProps.activeThreadId}
          me={cardProps.me}
          readOnly={cardProps.readOnly}
          now={cardProps.now}
          actions={cardProps.actions}
          onSelect={cardProps.onSelect}
        />
      ))}
    </section>
  );
}
