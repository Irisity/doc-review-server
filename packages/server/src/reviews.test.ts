import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Actor } from './comments';
import { closeReview, markReviewed, requestPublish, ReviewError } from './reviews';
import { Store } from './store';

const anna: Actor = { user: { id: 'local:anna', name: 'Anna' }, kind: 'human' };
const bo: Actor = { user: { id: 'fake:bo', name: 'Bo' }, kind: 'human' };
const agent: Actor = { user: anna.user, kind: 'agent' };
const at = new Date('2026-12-04T10:00:00Z');

let store: Store;

beforeEach(() => {
  store = new Store(':memory:');
  store.saveUser(anna.user);
  store.createReview({
    id: 'r_1',
    title: 'plan.md',
    owner: anna.user.id,
    state: 'open',
    createdAt: at.toISOString(),
  });
});

afterEach(() => {
  store.close();
});

function refusal(work: () => unknown): ReviewError {
  try {
    work();
  } catch (error) {
    if (error instanceof ReviewError) return error;
    throw error;
  }
  throw new Error('The request was not refused.');
}

function events() {
  return store.eventsAfter('r_1', 0).map((event) => [event.type, event.payload]);
}

describe('closing a review', () => {
  it("closes the review as the author's agent, and says who closed it", () => {
    const review = closeReview(store, agent, 'r_1', at);

    expect(review.state).toBe('closed');
    expect(store.getReview('r_1')?.state).toBe('closed');
    expect(events()).toEqual([['review.closed', { by: { name: 'Anna', kind: 'agent' } }]]);
  });

  it("closes the review from the author's browser", () => {
    expect(closeReview(store, anna, 'r_1', at).state).toBe('closed');
  });

  it('changes nothing when the review is already closed', () => {
    closeReview(store, anna, 'r_1', at);
    closeReview(store, anna, 'r_1', at);

    expect(events()).toHaveLength(1);
  });

  it('refuses a reviewer who is not the author', () => {
    expect(refusal(() => closeReview(store, bo, 'r_1', at)).kind).toBe('forbidden');
    expect(store.getReview('r_1')?.state).toBe('open');
  });

  it('refuses a review that does not exist', () => {
    expect(refusal(() => closeReview(store, anna, 'r_2', at)).kind).toBe('review-not-found');
  });
});

describe('asking for an update', () => {
  it("writes a publish.requested event from the author's browser", () => {
    const seq = requestPublish(store, anna, 'r_1', at);

    expect(store.eventsAfter('r_1', 0)).toMatchObject([
      { seq, type: 'publish.requested', payload: { by: { name: 'Anna', kind: 'human' } } },
    ]);
  });

  it('refuses the agent, which makes the update itself', () => {
    expect(refusal(() => requestPublish(store, agent, 'r_1', at)).kind).toBe('forbidden');
  });

  it('refuses a reviewer who is not the author', () => {
    expect(refusal(() => requestPublish(store, bo, 'r_1', at)).kind).toBe('forbidden');
    expect(events()).toEqual([]);
  });

  it('refuses a closed review', () => {
    closeReview(store, anna, 'r_1', at);

    expect(refusal(() => requestPublish(store, anna, 'r_1', at)).kind).toBe('review-closed');
  });
});

describe('marking a revision as reviewed', () => {
  beforeEach(() => {
    store.createDocument({ id: 'd_1', reviewId: 'r_1', repository: 'org/repo', path: 'plan.md' });
    for (const number of [1, 2, 3]) {
      store.addRevision({
        documentId: 'd_1',
        number,
        content: `Revision ${number}.`,
        sha256: String(number),
        publisher: anna.user.id,
        publishedAt: at.toISOString(),
      });
    }
  });

  function rootComment(id: string, author: Actor, state: 'open' | 'resolved') {
    store.saveUser(author.user);
    store.insertComment({
      id,
      reviewId: 'r_1',
      documentId: 'd_1',
      threadId: null,
      author: author.user.id,
      authorKind: author.kind,
      body: 'Why?',
      sentToAgent: true,
      answersSeq: null,
      plannedChange: false,
      state,
      resolvedBy: null,
      createdAt: at.toISOString(),
      updatedAt: at.toISOString(),
    });
  }

  it('records the checkpoint and tells the agent who finished which revision', () => {
    rootComment('c_1', bo, 'open');
    rootComment('c_2', bo, 'resolved');
    rootComment('c_3', anna, 'open');

    const checkpoint = markReviewed(store, bo, 'r_1', 'd_1', 2, at);

    expect(checkpoint).toEqual({ revision: 2, reviewedAt: at.toISOString() });
    expect(store.getCheckpoint(bo.user.id, 'd_1')).toEqual(checkpoint);
    expect(events()).toEqual([
      [
        'revision.reviewed',
        {
          documentId: 'd_1',
          repository: 'org/repo',
          document: 'plan.md',
          revision: 2,
          by: { name: 'Bo', kind: 'human' },
          openThreads: 1,
        },
      ],
    ]);
  });

  it('moves the checkpoint forward to a newer revision', () => {
    markReviewed(store, anna, 'r_1', 'd_1', 1, at);
    const later = new Date('2026-12-04T11:00:00Z');

    expect(markReviewed(store, anna, 'r_1', 'd_1', 3, later)).toEqual({
      revision: 3,
      reviewedAt: later.toISOString(),
    });
    expect(events().map(([type]) => type)).toEqual(['revision.reviewed', 'revision.reviewed']);
  });

  it('keeps the checkpoint and writes no event for a revision at or before it', () => {
    markReviewed(store, anna, 'r_1', 'd_1', 2, at);

    expect(markReviewed(store, anna, 'r_1', 'd_1', 1, new Date()).revision).toBe(2);
    expect(markReviewed(store, anna, 'r_1', 'd_1', 2, new Date()).reviewedAt).toBe(
      at.toISOString(),
    );
    expect(events()).toHaveLength(1);
  });

  it("keeps each reviewer's checkpoint apart", () => {
    markReviewed(store, anna, 'r_1', 'd_1', 3, at);
    markReviewed(store, bo, 'r_1', 'd_1', 1, at);

    expect(store.getCheckpoint(anna.user.id, 'd_1')?.revision).toBe(3);
    expect(store.getCheckpoint(bo.user.id, 'd_1')?.revision).toBe(1);
  });

  it('refuses the agent, which only publishes', () => {
    expect(refusal(() => markReviewed(store, agent, 'r_1', 'd_1', 1, at)).kind).toBe('forbidden');
    expect(events()).toEqual([]);
  });

  it('refuses a closed review', () => {
    closeReview(store, anna, 'r_1', at);

    expect(refusal(() => markReviewed(store, anna, 'r_1', 'd_1', 1, at)).kind).toBe(
      'review-closed',
    );
  });

  it('refuses a revision the document does not have, and names the parameter', () => {
    const error = refusal(() => markReviewed(store, anna, 'r_1', 'd_1', 4, at));

    expect([error.kind, error.param]).toEqual(['invalid', 'revision']);
  });

  it('refuses a document of another review, and a review that does not exist', () => {
    expect(refusal(() => markReviewed(store, anna, 'r_1', 'd_2', 1, at)).kind).toBe(
      'document-not-found',
    );
    expect(refusal(() => markReviewed(store, anna, 'r_2', 'd_1', 1, at)).kind).toBe(
      'review-not-found',
    );
  });
});
