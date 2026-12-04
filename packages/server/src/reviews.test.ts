import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Actor } from './comments';
import { closeReview, requestPublish, ReviewError } from './reviews';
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
