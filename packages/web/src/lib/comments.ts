import type {
  CommentAnchor,
  CommentAuthor,
  CommentEntry,
  CommentThread,
  Me,
  ReviewDocument,
} from './api';
import type { AgentProgress } from './agent-progress';

/** The size of a comment's text as the server counts it. */
export function commentBytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * The name the page shows for an author. The agent acts under the author's
 * account, so its own name would read as the author's, and the page calls it
 * Agent.
 */
export function authorName(author: CommentAuthor): string {
  return author.kind === 'agent' ? 'Agent' : author.name;
}

/** Whether `text` mentions the agent with `@agent`, which ticks Send to agent. */
export function mentionsAgent(text: string): boolean {
  return /(^|[^\w@])@agent\b/i.test(text);
}

/**
 * Whether Send to agent starts ticked on a reply to `thread`. It does when the
 * reply directly follows the agent's message, and not otherwise.
 */
export function replyGoesToAgentByDefault(thread: CommentThread): boolean {
  const last = thread.replies[thread.replies.length - 1] ?? thread;
  return last.author.kind === 'agent';
}

/** The thread's anchor on `revision`, or undefined when it has none there. */
export function anchorOn(thread: CommentThread, revision: number): CommentAnchor | undefined {
  return thread.anchors.find((anchor) => anchor.revision === revision);
}

/** The quote the thread was first made on. */
export function originalQuote(thread: CommentThread): string {
  return thread.anchors[0]?.quote ?? '';
}

/**
 * Whether the signed-in person may edit or delete `comment`. Only its human
 * author may, and only while nobody has replied after it.
 *
 * `position` is the comment's place in its thread: 0 for the root, and 1 and
 * up for the replies in order.
 */
export function canChange(
  thread: CommentThread,
  comment: CommentEntry,
  position: number,
  me: Me | null,
): boolean {
  if (!me || comment.author.kind !== 'human' || comment.author.id !== me.id) return false;
  return position === thread.replies.length;
}

/** How many open threads each document has, by document id. */
export function openThreadCounts(threads: readonly CommentThread[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const thread of threads) {
    if (thread.state !== 'open') continue;
    counts.set(thread.documentId, (counts.get(thread.documentId) ?? 0) + 1);
  }
  return counts;
}

/** How the page shows one thread on the revision in view. */
export interface ThreadOnRevision {
  thread: CommentThread;
  anchor: CommentAnchor;
}

/**
 * Sort a document's threads for the revision in view. A thread with no anchor
 * on that revision is left out. A resolved thread is left out unless
 * `showResolved` is set. `orphaned` holds the threads whose text is gone, and
 * `anchored` holds the rest.
 */
export function threadsOnRevision(
  threads: readonly CommentThread[],
  documentId: string,
  revision: number,
  showResolved: boolean,
): { anchored: ThreadOnRevision[]; orphaned: ThreadOnRevision[] } {
  const anchored: ThreadOnRevision[] = [];
  const orphaned: ThreadOnRevision[] = [];
  for (const thread of threads) {
    if (thread.documentId !== documentId) continue;
    if (thread.state === 'resolved' && !showResolved) continue;
    const anchor = anchorOn(thread, revision);
    if (!anchor) continue;
    (anchor.status === 'orphaned' ? orphaned : anchored).push({ thread, anchor });
  }
  return { anchored, orphaned };
}

/**
 * The agent's planned changes that it hasn't published yet. A reply that plans
 * a change counts until the agent publishes a revision of the thread's
 * document after it.
 */
export interface PlannedChanges {
  /** The changes planned since the author last clicked Update the docs. */
  waiting: number;
  /** The changes the author's latest click asked for. */
  requested: number;
}

/**
 * Count the agent's planned changes, split at `updateRequestedAt`, the time
 * the author last clicked **Update the docs**.
 */
export function plannedChanges(
  threads: readonly CommentThread[],
  documents: readonly ReviewDocument[],
  updateRequestedAt?: string,
): PlannedChanges {
  const lastPublished = new Map(
    documents.map((document) => [document.id, document.revisions.at(-1)?.publishedAt ?? '']),
  );
  const requestedAt = updateRequestedAt ? Date.parse(updateRequestedAt) : -Infinity;
  const counts: PlannedChanges = { waiting: 0, requested: 0 };
  for (const thread of threads) {
    const published = Date.parse(lastPublished.get(thread.documentId) ?? '');
    for (const reply of thread.replies) {
      const at = Date.parse(reply.createdAt);
      if (!reply.plannedChange || at <= published) continue;
      if (at > requestedAt) counts.waiting++;
      else counts.requested++;
    }
  }
  return counts;
}

/**
 * Whether the agent has published every change it planned in `thread`, so
 * that the thread only waits for a reviewer to check the change and resolve
 * it. That holds when all of these do:
 *
 * - The thread is open.
 * - The agent planned at least one change in it.
 * - `document` has a revision published after each of those plans.
 * - The thread's last comment is the agent's, so no reviewer has answered it
 *   since.
 *
 * `document` must be the thread's own document.
 */
export function changePublished(thread: CommentThread, document: ReviewDocument): boolean {
  if (thread.state !== 'open') return false;
  const plans = thread.replies.filter((reply) => reply.plannedChange);
  if (plans.length === 0) return false;
  const published = Date.parse(document.revisions.at(-1)?.publishedAt ?? '');
  if (!plans.every((plan) => Date.parse(plan.createdAt) <= published)) return false;
  return thread.replies[thread.replies.length - 1].author.kind === 'agent';
}

/**
 * What a thread that waits for the agent says about it, or null for a thread
 * that waits for nothing, or when the page doesn't know where the agent is.
 */
export function agentLine(
  thread: CommentThread,
  agent: AgentProgress | null,
): 'replying' | 'waiting' | 'away' | null {
  if (thread.awaitingAgent === undefined || thread.state !== 'open' || !agent) return null;
  if (agent.received >= thread.awaitingAgent) return 'replying';
  return agent.watching ? 'waiting' : 'away';
}
