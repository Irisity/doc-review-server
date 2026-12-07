import { describe, expect, it } from 'vitest';
import { eventEffect } from './review-events';

const event = (fields: object) => JSON.stringify({ v: 1, review: 'r1', ...fields });

describe('eventEffect', () => {
  it('keeps the agent status that an agent.status event gives', () => {
    expect(
      eventEffect(event({ type: 'agent.status', watching: true, since: '2026-12-03T10:42:00Z' })),
    ).toEqual({ status: { watching: true, since: '2026-12-03T10:42:00Z' } });
  });

  it('ignores an agent.status event that lacks its fields', () => {
    expect(eventEffect(event({ type: 'agent.status', watching: 'yes' }))).toBeNull();
  });

  it('keeps how far the agent has read, as an agent.received event gives it', () => {
    expect(eventEffect(event({ type: 'agent.received', upTo: 12 }))).toEqual({ received: 12 });
  });

  it('ignores an agent.received event without a sequence number', () => {
    expect(eventEffect(event({ type: 'agent.received', upTo: 'twelve' }))).toBeNull();
    expect(eventEffect(event({ type: 'agent.received' }))).toBeNull();
  });

  it.each([
    'comment.created',
    'comment.updated',
    'comment.deleted',
    'comment.resolved',
    'comment.reopened',
  ])('rereads only the comments on %s', (type) => {
    expect(eventEffect(event({ seq: 4, type }))).toEqual({
      reload: { review: false, comments: true, newRevision: false },
    });
  });

  it('rereads the review and the comments on revision.published, and marks the new revision', () => {
    expect(eventEffect(event({ seq: 4, type: 'revision.published' }))).toEqual({
      reload: { review: true, comments: true, newRevision: true },
    });
  });

  it.each(['review.closed', 'review.reopened'])(
    'rereads the review and the comments on %s',
    (type) => {
      expect(eventEffect(event({ seq: 4, type }))).toEqual({
        reload: { review: true, comments: true, newRevision: false },
      });
    },
  );

  it.each(['revision.reviewed', 'publish.requested'])(
    'rereads the review on %s, which moves a checkpoint or the update request',
    (type) => {
      expect(eventEffect(event({ seq: 4, type }))).toEqual({
        reload: { review: true, comments: false, newRevision: false },
      });
    },
  );

  it.each(['presence.changed'])('does nothing on %s, which the page does not show', (type) => {
    expect(eventEffect(event({ seq: 4, type }))).toBeNull();
  });

  it('ignores data that is not an event', () => {
    expect(eventEffect('not json')).toBeNull();
    expect(eventEffect('null')).toBeNull();
    expect(eventEffect('{"v":1}')).toBeNull();
  });
});
