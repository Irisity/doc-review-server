import type { Actor } from './comments';
import type { DocumentRecord, ReviewRecord, ReviewState } from './publish';
import type { User } from './user';

/** A reviewer's checkpoint on one document: the newest revision they marked as reviewed. */
export interface Checkpoint {
  revision: number;
  /** When the reviewer clicked Mark as reviewed, as an ISO 8601 time. */
  reviewedAt: string;
}

/** The storage that closing a review, asking for an update and marking a revision need. */
export interface ReviewStore {
  /** `work` must be synchronous, and must not call `transaction` again. */
  transaction<T>(work: () => T): T;
  saveUser(user: User): void;
  getReview(id: string): ReviewRecord | undefined;
  setReviewState(id: string, state: ReviewState): void;
  getDocument(reviewId: string, documentId: string): DocumentRecord | undefined;
  latestRevisionNumber(documentId: string): number | undefined;
  getCheckpoint(userId: string, documentId: string): Checkpoint | undefined;
  setCheckpoint(reviewId: string, userId: string, documentId: string, checkpoint: Checkpoint): void;
  /** How many open threads `userId` started on the document. */
  openThreadsBy(userId: string, documentId: string): number;
  appendEvent(reviewId: string, type: string, payload: object, at: string): number;
}

/** Why a review request was refused. The HTTP layer turns each kind into a status. */
export class ReviewError extends Error {
  readonly kind:
    | 'review-not-found'
    | 'document-not-found'
    | 'forbidden'
    | 'review-closed'
    | 'invalid';
  /** For an `invalid` request, the parameter it gets wrong. */
  readonly param?: string;

  constructor(kind: ReviewError['kind'], message: string, param?: string) {
    super(message);
    this.kind = kind;
    this.param = param;
  }
}

/**
 * Close a review, which then takes no changes until a publish reopens it.
 * The author's agent and the author's browser may close it. Closing a closed
 * review changes nothing and writes no event.
 */
export function closeReview(
  store: ReviewStore,
  actor: Actor,
  reviewId: string,
  now: Date,
): ReviewRecord {
  return store.transaction(() => {
    const review = ownReview(store, actor, reviewId, 'close');
    if (review.state === 'closed') return review;
    store.setReviewState(review.id, 'closed');
    store.appendEvent(review.id, 'review.closed', { by: by(actor) }, now.toISOString());
    return { ...review, state: 'closed' };
  });
}

/**
 * Ask the agent to make the changes it planned and publish them, as the
 * **Update the docs** button does. Only the author, in a browser, may ask.
 * Returns the sequence number of the `publish.requested` event.
 */
export function requestPublish(
  store: ReviewStore,
  actor: Actor,
  reviewId: string,
  now: Date,
): number {
  return store.transaction(() => {
    const review = ownReview(store, actor, reviewId, 'ask for an update of');
    if (actor.kind !== 'human') {
      throw new ReviewError('forbidden', 'Only the author, in a browser, asks for an update.');
    }
    if (review.state === 'closed') {
      throw new ReviewError('review-closed', 'The review is closed, so it takes no update.');
    }
    return store.appendEvent(review.id, 'publish.requested', { by: by(actor) }, now.toISOString());
  });
}

/**
 * Record that a reviewer finished revision `revision` of a document, as the
 * **Mark as reviewed** button does, and tell the agent with a
 * `revision.reviewed` event. A checkpoint only moves forward, so marking a
 * revision at or before the reviewer's checkpoint changes nothing and writes
 * no event. Returns the reviewer's checkpoint after the request.
 *
 * Only a person marks a revision as reviewed. The agent only publishes.
 */
export function markReviewed(
  store: ReviewStore,
  actor: Actor,
  reviewId: string,
  documentId: string,
  revision: number,
  now: Date,
): Checkpoint {
  return store.transaction(() => {
    const review = store.getReview(reviewId);
    if (!review) throw new ReviewError('review-not-found', 'No such review exists.');
    const document = store.getDocument(review.id, documentId);
    if (!document) throw new ReviewError('document-not-found', 'The review has no such document.');
    if (actor.kind !== 'human') {
      throw new ReviewError('forbidden', 'Only a reviewer marks a revision as reviewed.');
    }
    if (review.state === 'closed') {
      throw new ReviewError('review-closed', 'The review is closed, so it takes no checkpoints.');
    }
    const latest = store.latestRevisionNumber(document.id) ?? 0;
    if (revision > latest) {
      throw new ReviewError(
        'invalid',
        `The document has no revision ${revision}. Its latest is ${latest}.`,
        'revision',
      );
    }
    const user = actor.user;
    const current = store.getCheckpoint(user.id, document.id);
    if (current && current.revision >= revision) return current;
    const checkpoint = { revision, reviewedAt: now.toISOString() };
    store.saveUser(user);
    store.setCheckpoint(review.id, user.id, document.id, checkpoint);
    store.appendEvent(
      review.id,
      'revision.reviewed',
      {
        documentId: document.id,
        repository: document.repository,
        document: document.path,
        revision,
        by: by(actor),
        openThreads: store.openThreadsBy(user.id, document.id),
      },
      checkpoint.reviewedAt,
    );
    return checkpoint;
  });
}

function ownReview(store: ReviewStore, actor: Actor, reviewId: string, verb: string): ReviewRecord {
  const review = store.getReview(reviewId);
  if (!review) throw new ReviewError('review-not-found', 'No such review exists.');
  if (review.owner !== actor.user.id) {
    throw new ReviewError('forbidden', `Only the review's author can ${verb} it.`);
  }
  return review;
}

function by(actor: Actor): { name: string; kind: Actor['kind'] } {
  return { name: actor.user.name, kind: actor.kind };
}
