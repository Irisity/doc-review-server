/** Whether the agent watches the review, and since when, as an `agent.status` event says. */
export interface AgentStatus {
  watching: boolean;
  /** When the agent started or stopped watching, as an ISO 8601 time. */
  since: string;
}

/**
 * The fields every event on a review's event stream carries, in the design's
 * event format. A live-only event, such as `agent.status`, has no `seq`.
 */
export interface ReviewEvent {
  v: number;
  seq?: number;
  type: string;
  review: string;
}

/** What the page has to read from the server again after an event. */
export interface Reload {
  review: boolean;
  comments: boolean;
  /** Whether the event says the agent published a new revision. */
  newRevision: boolean;
}

/**
 * What one event changes on the page, or null when the page has nothing to
 * do. `received` is the newest sequence number the agent has read, as an
 * `agent.received` event gives it.
 */
export type EventEffect =
  | { status: AgentStatus }
  | { received: number }
  | { reload: Reload }
  | null;

/** Every reread the page does when its event stream opens or reopens. */
export const RELOAD_ALL: Reload = { review: true, comments: true, newRevision: false };

/**
 * Read the `data` of one message on the event stream. A new revision brings
 * new anchors, so it rereads the comments as well as the review. A revision
 * marked as reviewed rereads the review, which holds the reader's checkpoints,
 * and an update request rereads it for the request's time. The page
 * ignores data it cannot read and event types it does not show.
 */
export function eventEffect(data: string): EventEffect {
  let event: unknown;
  try {
    event = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof event !== 'object' || event === null) return null;
  const { type } = event as Partial<ReviewEvent>;
  if (type === 'agent.status') {
    const { watching, since } = event as Partial<AgentStatus>;
    if (typeof watching !== 'boolean' || typeof since !== 'string') return null;
    return { status: { watching, since } };
  }
  if (type === 'agent.received') {
    const { upTo } = event as { upTo?: unknown };
    if (typeof upTo !== 'number' || !Number.isSafeInteger(upTo) || upTo < 0) return null;
    return { received: upTo };
  }
  if (typeof type !== 'string') return null;
  if (type.startsWith('comment.')) {
    return { reload: { review: false, comments: true, newRevision: false } };
  }
  if (type === 'revision.published') return { reload: { ...RELOAD_ALL, newRevision: true } };
  if (type === 'review.closed' || type === 'review.reopened') return { reload: RELOAD_ALL };
  // A checkpoint the reader set in another tab moves their marks in this one,
  // and an update request turns off the author's Update the docs button.
  if (type === 'revision.reviewed' || type === 'publish.requested') {
    return { reload: { review: true, comments: false, newRevision: false } };
  }
  return null;
}
