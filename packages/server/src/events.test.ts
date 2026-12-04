import { createHash } from 'node:crypto';
import { markdownFormat, type Selection } from '@doc-review/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Anchoring } from './anchors';
import { commentEventPayload, Comments, type Actor, type CommentRecord } from './comments';
import {
  agentActsOn,
  eventView,
  mergeEvents,
  outstandingWork,
  threadsSentToAgent,
  type EventRecord,
} from './events';
import { publish } from './publish';
import { requestPublish } from './reviews';
import { Store } from './store';

const anna: Actor = { user: { id: 'local:anna', name: 'Anna' }, kind: 'human' };
const bo: Actor = { user: { id: 'fake:bo', name: 'Bo' }, kind: 'human' };
const agent: Actor = { user: anna.user, kind: 'agent' };

const PLAN = '# Plan\n\nThe probe runs every 30 seconds.\n\nResults go to the store.\n';

let store: Store;
let comments: Comments;
let anchoring: Anchoring;
let clock: number;
let ids: number;
let reviewId: string;
let documentId: string;

beforeEach(() => {
  store = new Store(':memory:');
  anchoring = new Anchoring(store, markdownFormat);
  clock = Date.parse('2026-12-04T10:00:00Z');
  ids = 0;
  comments = new Comments({ store, anchoring, now, newId: () => `c_${++ids}` });
  const result = publishPlan(PLAN);
  reviewId = result.review.id;
  documentId = result.files[0].documentId;
});

afterEach(() => {
  store.close();
});

function now(): Date {
  return new Date((clock += 1000));
}

function publishPlan(content: string) {
  return publish(
    {
      store,
      format: markdownFormat,
      now,
      newId: (prefix) => `${prefix}_${++ids}`,
      sha256: (text) => createHash('sha256').update(text).digest('hex'),
      anchoring,
    },
    anna.user,
    { newReview: false, files: [{ repository: 'Irisity/plans', path: 'plan.md', content }] },
  );
}

function selection(quote: string): Selection {
  const { text } = markdownFormat.render(PLAN).rendered;
  const at = text.indexOf(quote);
  return { quote, prefix: text.slice(0, at), suffix: text.slice(at + quote.length), offset: at };
}

function thread(body: string, sentToAgent = true, actor = bo): CommentRecord {
  return comments.createRoot(actor, reviewId, {
    documentId,
    revision: 1,
    body,
    sentToAgent,
    selection: selection('Results go to the store.'),
  });
}

function seqOf(type: string, commentId?: string): number {
  const event = store
    .eventsAfter(reviewId, 0)
    .findLast((e) => e.type === type && (!commentId || e.payload.comment === commentId));
  if (!event) throw new Error(`No ${type} event.`);
  return event.seq;
}

function answer(comment: CommentRecord, seq = seqOf('comment.created', comment.id)) {
  return comments.reply(agent, comment.id, { body: 'Planned.', sentToAgent: false, seq });
}

function outstanding(): { seq: number; type: string; text?: unknown }[] {
  return outstandingWork({
    comments: store.listComments(reviewId),
    events: store.eventsAfter(reviewId, 0),
    currentPayload: (comment) =>
      commentEventPayload(
        store,
        store.getDocument(reviewId, comment.documentId)!,
        comment,
        store.anchorsOf(comment.threadId ?? comment.id).at(-1)!,
      ),
  }).map((event) => ({ seq: event.seq, type: event.type, text: event.payload.reviewer_text }));
}

describe('which events the agent acts on', () => {
  function acts(type: string, payload: Record<string, unknown>, sent: string[] = []): boolean {
    const event: EventRecord = { seq: 1, reviewId, type, payload, createdAt: '' };
    return agentActsOn(event, new Set(sent));
  }

  it('takes comment events only for comments sent to the agent', () => {
    expect(acts('comment.created', { sentToAgent: true })).toBe(true);
    expect(acts('comment.created', { sentToAgent: false })).toBe(false);
    expect(acts('comment.updated', { sentToAgent: false })).toBe(false);
    expect(acts('comment.deleted', { sentToAgent: true })).toBe(true);
  });

  it('takes a resolve or reopen for a thread that holds a comment sent to the agent', () => {
    expect(acts('comment.resolved', { thread: 'c_1', sentToAgent: false }, ['c_1'])).toBe(true);
    expect(acts('comment.reopened', { thread: 'c_1', sentToAgent: false }, ['c_2'])).toBe(false);
  });

  it('falls back to the root when the resolved thread no longer exists', () => {
    expect(acts('comment.resolved', { thread: 'c_9', sentToAgent: true })).toBe(true);
  });

  it('takes review-wide requests and leaves out what the agent causes itself', () => {
    expect(acts('publish.requested', {})).toBe(true);
    expect(acts('revision.reviewed', {})).toBe(true);
    expect(acts('review.closed', {})).toBe(true);
    expect(acts('revision.published', {})).toBe(false);
    expect(acts('review.reopened', {})).toBe(false);
  });
});

describe('threads sent to the agent', () => {
  it('counts a thread whose reply alone went to the agent', () => {
    const root = thread('Between us.', false);
    comments.reply(anna, root.id, { body: '@agent what do you think?', sentToAgent: true });
    const quiet = thread('Also between us.', false);

    const sent = threadsSentToAgent(store.listComments(reviewId));

    expect(sent.has(root.id)).toBe(true);
    expect(sent.has(quiet.id)).toBe(false);
  });
});

describe('the outstanding work', () => {
  it('replays an unanswered comment with its latest text and its original sequence number', () => {
    const root = thread('Why every 30 seconds?');
    const created = seqOf('comment.created', root.id);
    comments.edit(bo, root.id, 'Why every 30 seconds? The old one ran every 5 minutes.');

    expect(outstanding()).toContainEqual({
      seq: created,
      type: 'comment.created',
      text: 'Why every 30 seconds? The old one ran every 5 minutes.',
    });
  });

  it('leaves out a comment the agent answered, one not sent to it, and a resolved one', () => {
    answer(thread('Answered.'));
    thread('Between us.', false);
    const resolved = thread('Resolved before any update.');
    comments.resolve(bo, resolved.id);
    publishPlan(PLAN.replace('30 seconds', 'minute'));

    expect(outstanding()).toEqual([]);
  });

  it('counts a reply that answered an older event as not covering a newer comment', () => {
    const root = thread('First question.');
    const firstSeq = seqOf('comment.created', root.id);
    const followUp = comments.reply(bo, root.id, { body: 'And another.', sentToAgent: true });
    answer(root, firstSeq);

    expect(outstanding()).toEqual([
      { seq: seqOf('comment.created', followUp.id), type: 'comment.created', text: 'And another.' },
    ]);
  });

  it('replays the latest edit that the agent reply did not see', () => {
    const root = thread('Version one.');
    const seq = seqOf('comment.created', root.id);
    comments.edit(bo, root.id, 'Version two.');
    comments.edit(bo, root.id, 'Version three.');
    answer(root, seq);

    expect(outstanding()).toEqual([
      { seq: seqOf('comment.updated', root.id), type: 'comment.updated', text: 'Version three.' },
    ]);
  });

  it('replays a deletion of a comment sent to the agent until the next revision', () => {
    const root = thread('Drop this.');
    comments.delete(bo, root.id);
    const deleted = seqOf('comment.deleted', root.id);

    expect(outstanding()).toEqual([{ seq: deleted, type: 'comment.deleted', text: 'Drop this.' }]);

    publishPlan(PLAN.replace('30 seconds', 'minute'));
    expect(outstanding()).toEqual([]);
  });

  it('replays a thread resolved before the agent replied, until the next revision', () => {
    const root = thread('Never mind.');
    comments.resolve(bo, root.id);

    expect(outstanding().map((e) => e.type)).toEqual(['comment.resolved']);

    publishPlan(PLAN.replace('30 seconds', 'minute'));
    expect(outstanding()).toEqual([]);
  });

  it('leaves out a thread resolved after the agent replied', () => {
    const root = thread('Answer me.');
    answer(root);
    comments.resolve(bo, root.id);

    expect(outstanding()).toEqual([]);
  });

  it('replays the latest update request only while no revision followed it', () => {
    requestPublish(store, anna, reviewId, now());
    const latest = requestPublish(store, anna, reviewId, now());

    expect(outstanding()).toEqual([{ seq: latest, type: 'publish.requested', text: undefined }]);

    publishPlan(PLAN.replace('30 seconds', 'minute'));
    expect(outstanding()).toEqual([]);
  });

  it('lists its events oldest first', () => {
    const first = thread('One.');
    requestPublish(store, anna, reviewId, now());
    const second = thread('Two.');

    expect(outstanding().map((e) => e.seq)).toEqual([
      seqOf('comment.created', first.id),
      seqOf('publish.requested'),
      seqOf('comment.created', second.id),
    ]);
  });
});

describe('merging outstanding work with newer events', () => {
  const event = (seq: number, text: string): EventRecord => ({
    seq,
    reviewId: 'r_1',
    type: 'comment.created',
    payload: { reviewer_text: text },
    createdAt: '',
  });

  it('keeps each sequence number once, oldest first, with the outstanding text', () => {
    const merged = mergeEvents(
      [event(2, 'latest'), event(7, 'old')],
      [event(5, 'new'), event(2, 'original')],
    );

    expect(merged.map((e) => [e.seq, e.payload.reviewer_text])).toEqual([
      [2, 'latest'],
      [5, 'new'],
      [7, 'old'],
    ]);
  });
});

describe('the event format', () => {
  it('puts the format version, sequence number, type and review first', () => {
    const view = eventView({
      seq: 57,
      reviewId: 'r_1',
      type: 'comment.created',
      payload: { comment: 'c_1' },
      createdAt: '',
    });

    expect(JSON.stringify(view)).toBe(
      '{"v":1,"seq":57,"type":"comment.created","review":"r_1","comment":"c_1"}',
    );
  });
});
