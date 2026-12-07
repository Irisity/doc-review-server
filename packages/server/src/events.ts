import type { CommentRecord } from './comments';

/** The event format version that every event carries in its `v` field. */
export const EVENT_FORMAT_VERSION = 1;

/** An event in a review's log, as the store keeps it. */
export interface EventRecord {
  seq: number;
  reviewId: string;
  type: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

/**
 * An event in the design's event format, as the event stream, the wait
 * endpoint and the tool print it. A live-only event has no `seq`.
 */
export type EventView = {
  v: typeof EVENT_FORMAT_VERSION;
  seq?: number;
  type: string;
  review: string;
} & Record<string, unknown>;

export function eventView(event: EventRecord): EventView {
  return {
    v: EVENT_FORMAT_VERSION,
    seq: event.seq,
    type: event.type,
    review: event.reviewId,
    ...event.payload,
  };
}

/** An event that the server sends live only, such as `agent.status`, without a sequence number. */
export function liveEventView(
  reviewId: string,
  type: string,
  payload: Record<string, unknown>,
): EventView {
  return { v: EVENT_FORMAT_VERSION, type, review: reviewId, ...payload };
}

/** The ids of the thread roots whose thread holds a comment sent to the agent. */
export function threadsSentToAgent(comments: readonly CommentRecord[]): Set<string> {
  const threads = new Set<string>();
  for (const comment of comments) {
    if (comment.sentToAgent) threads.add(comment.threadId ?? comment.id);
  }
  return threads;
}

/**
 * Whether the agent acts on `event`, as the design's list of what `watch` and
 * `wait` print says. `sentThreads` holds the roots of the threads that hold a
 * comment sent to the agent. A resolve or reopen event of a thread that no
 * longer exists falls back to whether its root was sent to the agent.
 */
export function agentActsOn(event: EventRecord, sentThreads: ReadonlySet<string>): boolean {
  switch (event.type) {
    case 'comment.created':
    case 'comment.updated':
    case 'comment.deleted':
      return event.payload.sentToAgent === true;
    case 'comment.resolved':
    case 'comment.reopened':
      return sentThreads.has(event.payload.thread as string) || event.payload.sentToAgent === true;
    case 'revision.reviewed':
    case 'publish.requested':
    case 'review.closed':
    case 'review.deleted':
      return true;
    default:
      return false;
  }
}

/**
 * `events` without each `review.closed` that a later `review.reopened` among
 * them undid. An agent that resumes from before a close then keeps watching
 * the review that a publish reopened since.
 */
export function withoutUndoneCloses(events: readonly EventRecord[]): EventRecord[] {
  const lastReopen = events.findLast((event) => event.type === 'review.reopened')?.seq ?? 0;
  return events.filter((event) => event.type !== 'review.closed' || event.seq > lastReopen);
}

/** What `outstandingWork` reads about a review. */
export interface ReviewHistory {
  /** Every comment and reply of the review that still exists. */
  comments: readonly CommentRecord[];
  /** Every event of the review, oldest first. */
  events: readonly EventRecord[];
  /**
   * The payload of a `comment.created` event for `comment` as it stands now,
   * with its latest text and its thread's latest anchor.
   */
  currentPayload(comment: CommentRecord): Record<string, unknown>;
}

/**
 * The work still outstanding for the agent, as the design's agent workflow
 * lists it, oldest first. Each event keeps its original sequence number, so
 * an agent that already handled one skips it.
 *
 * The agent answered a comment when one of its replies in the comment's
 * thread names an event at or after the comment's `comment.created` event.
 * A reply names the latest event about the thread that the agent read, so it
 * covers every comment of the thread up to that event.
 */
export function outstandingWork(history: ReviewHistory): EventRecord[] {
  const { comments, events } = history;
  const byId = new Map(comments.map((comment) => [comment.id, comment]));
  const createdSeq = new Map<string, number>();
  const latestUpdate = new Map<string, EventRecord>();
  const latestResolve = new Map<string, EventRecord>();
  const latestRevision = new Map<string, number>();
  const deletions: EventRecord[] = [];
  let lastRevisionInReview = 0;
  let lastPublishRequest: EventRecord | undefined;
  for (const event of events) {
    const commentId = event.payload.comment as string;
    switch (event.type) {
      case 'comment.created':
        createdSeq.set(commentId, event.seq);
        break;
      case 'comment.updated':
        latestUpdate.set(commentId, event);
        break;
      case 'comment.deleted':
        deletions.push(event);
        break;
      case 'comment.resolved':
        latestResolve.set(event.payload.thread as string, event);
        break;
      case 'revision.published':
        latestRevision.set(event.payload.documentId as string, event.seq);
        lastRevisionInReview = event.seq;
        break;
      case 'publish.requested':
        lastPublishRequest = event;
        break;
    }
  }

  // Each agent reply, by thread, with the event its own creation wrote.
  const agentReplies = new Map<string, { createdSeq: number; answersSeq: number }[]>();
  for (const comment of comments) {
    if (comment.authorKind !== 'agent' || comment.threadId === null) continue;
    const list = agentReplies.get(comment.threadId) ?? [];
    list.push({ createdSeq: createdSeq.get(comment.id) ?? 0, answersSeq: comment.answersSeq ?? 0 });
    agentReplies.set(comment.threadId, list);
  }
  /** The newest event the agent's replies in the thread answered, among replies written before `before`. */
  const answeredUpTo = (thread: string, before = Infinity): number =>
    Math.max(
      0,
      ...(agentReplies.get(thread) ?? [])
        .filter((reply) => reply.createdSeq < before)
        .map((reply) => reply.answersSeq),
    );
  const sentByPerson = (comment: CommentRecord) =>
    comment.sentToAgent && comment.authorKind === 'human' && createdSeq.has(comment.id);

  const outstanding: EventRecord[] = [];
  for (const comment of comments) {
    if (!sentByPerson(comment)) continue;
    const thread = comment.threadId ?? comment.id;
    if (byId.get(thread)?.state !== 'open') continue;
    const created = createdSeq.get(comment.id)!;
    const answered = answeredUpTo(thread);
    if (answered < created) {
      outstanding.push({
        seq: created,
        reviewId: comment.reviewId,
        type: 'comment.created',
        payload: history.currentPayload(comment),
        createdAt: comment.createdAt,
      });
      continue;
    }
    const update = latestUpdate.get(comment.id);
    if (update && update.seq > answered) outstanding.push(update);
  }

  for (const deletion of deletions) {
    const { payload } = deletion;
    const author = payload.author as { kind?: string } | undefined;
    if (payload.sentToAgent !== true || author?.kind !== 'human') continue;
    if (deletion.seq > (latestRevision.get(payload.documentId as string) ?? 0)) {
      outstanding.push(deletion);
    }
  }

  for (const [thread, resolve] of latestResolve) {
    const root = byId.get(thread);
    if (root?.state !== 'resolved') continue;
    if (resolve.seq <= (latestRevision.get(root.documentId) ?? 0)) continue;
    const answered = answeredUpTo(thread, resolve.seq);
    const unanswered = comments.some(
      (comment) =>
        (comment.threadId ?? comment.id) === thread &&
        sentByPerson(comment) &&
        createdSeq.get(comment.id)! < resolve.seq &&
        createdSeq.get(comment.id)! > answered,
    );
    if (unanswered) outstanding.push(resolve);
  }

  if (lastPublishRequest && lastPublishRequest.seq > lastRevisionInReview) {
    outstanding.push(lastPublishRequest);
  }

  return outstanding.sort((a, b) => a.seq - b.seq);
}

/**
 * Merge outstanding work with newer events into one list, oldest first, with
 * each sequence number once. Where both hold an event, the outstanding one
 * wins, because it carries the comment's latest text.
 */
export function mergeEvents(
  outstanding: readonly EventRecord[],
  newer: readonly EventRecord[],
): EventRecord[] {
  const bySeq = new Map<number, EventRecord>();
  for (const event of newer) bySeq.set(event.seq, event);
  for (const event of outstanding) bySeq.set(event.seq, event);
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

/**
 * The open threads that wait for the agent's reply, each with the sequence
 * number of the newest event the agent has yet to answer in it. They are the
 * threads whose comments `outstandingWork` would give the agent. The page
 * compares each number with how far the agent has read, to say whether the
 * agent has the comment yet.
 */
export function threadsAwaitingAgent(
  comments: readonly CommentRecord[],
  events: readonly EventRecord[],
): Map<string, number> {
  const work = outstandingWork({
    comments,
    events,
    currentPayload: (comment) => ({ thread: comment.threadId ?? comment.id }),
  });
  const awaiting = new Map<string, number>();
  for (const event of work) {
    if (event.type !== 'comment.created' && event.type !== 'comment.updated') continue;
    const thread = event.payload.thread as string;
    awaiting.set(thread, Math.max(awaiting.get(thread) ?? 0, event.seq));
  }
  return awaiting;
}
