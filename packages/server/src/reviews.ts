import type { Actor } from './comments';
import type { ReviewRecord, ReviewState } from './publish';

/** The storage that closing a review and asking for an update need. */
export interface ReviewStore {
  /** `work` must be synchronous, and must not call `transaction` again. */
  transaction<T>(work: () => T): T;
  getReview(id: string): ReviewRecord | undefined;
  setReviewState(id: string, state: ReviewState): void;
  appendEvent(reviewId: string, type: string, payload: object, at: string): number;
}

/** Why a review request was refused. The HTTP layer turns each kind into a status. */
export class ReviewError extends Error {
  readonly kind: 'review-not-found' | 'forbidden' | 'review-closed';

  constructor(kind: ReviewError['kind'], message: string) {
    super(message);
    this.kind = kind;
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
