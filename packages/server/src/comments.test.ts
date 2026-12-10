import { createHash } from 'node:crypto';
import {
  markdownFormat,
  MAX_COMMENT_BYTES,
  type AnchorHint,
  type Selection,
} from '@doc-review/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Anchoring } from './anchors';
import { CommentError, Comments, type Actor } from './comments';
import { publish, PublishError } from './publish';
import { Store } from './store';

const anna: Actor = { user: { id: 'local:anna', name: 'Anna' }, kind: 'human' };
const bo: Actor = { user: { id: 'fake:bo', name: 'Bo' }, kind: 'human' };
const agent: Actor = { user: anna.user, kind: 'agent' };

const PLAN = [
  '# Plan',
  '',
  'The probe runs every 30 seconds.',
  '',
  'Results go to the store.',
  '',
  'Nothing else.',
].join('\n');

let store: Store;
let anchoring: Anchoring;
let comments: Comments;
let clock: number;
let ids: number;
let reviewId: string;
let documentId: string;

beforeEach(() => {
  store = new Store(':memory:');
  anchoring = new Anchoring(store, markdownFormat);
  clock = Date.parse('2026-12-04T10:00:00Z');
  ids = 0;
  comments = new Comments({
    store,
    anchoring,
    now: () => new Date((clock += 1000)),
    newId: () => `c_${++ids}`,
  });
  const result = publishPlan(PLAN);
  reviewId = result.review.id;
  documentId = result.files[0].documentId;
});

afterEach(() => {
  store.close();
});

function publishPlan(content: string, anchors?: Map<string, AnchorHint>) {
  return publish(
    {
      store,
      format: markdownFormat,
      now: () => new Date((clock += 1000)),
      newId: (prefix) => `${prefix}_${++ids}`,
      sha256: (text) => createHash('sha256').update(text).digest('hex'),
      anchoring,
    },
    anna.user,
    {
      newReview: false,
      files: [{ repository: 'Irisity/plans', path: 'plan.md', content }],
      ...(anchors && { anchors }),
    },
  );
}

/** Publish a request as Anna, with the same dependencies as `publishPlan`. */
function publishFile(request: Parameters<typeof publish>[2]) {
  return publish(
    {
      store,
      format: markdownFormat,
      now: () => new Date((clock += 1000)),
      newId: (prefix) => `${prefix}_${++ids}`,
      sha256: (text) => createHash('sha256').update(text).digest('hex'),
      anchoring,
    },
    anna.user,
    request,
  );
}

/** A selection of `quote` in a revision's rendered text, as a browser sends it. */
function selection(content: string, quote: string): Selection {
  const { text } = markdownFormat.render(content).rendered;
  const at = text.indexOf(quote);
  return {
    quote,
    prefix: text.slice(Math.max(0, at - 40), at),
    suffix: text.slice(at + quote.length, at + quote.length + 40),
    offset: at,
  };
}

function comment(quote = 'Results go to the store.', actor = anna, revision = 1, content = PLAN) {
  return comments.createRoot(actor, reviewId, {
    documentId,
    revision,
    body: `About ${quote}`,
    sentToAgent: true,
    selection: selection(content, quote),
  });
}

function events(type?: string) {
  return store.eventsAfter(reviewId, 0).filter((event) => !type || event.type === type);
}

function refusal(work: () => unknown): CommentError {
  try {
    work();
  } catch (error) {
    if (error instanceof CommentError) return error;
    throw error;
  }
  throw new Error('The request was not refused.');
}

describe('starting a thread', () => {
  it('stores the comment with an anchor on the revision read, and writes its event', () => {
    const root = comment();

    expect(store.anchorsOf(root.id)).toMatchObject([
      { revision: 1, lines: { start: 5, end: 5 }, anchor: { status: 'placed' } },
    ]);
    expect(events('comment.created').map((event) => event.payload)).toEqual([
      {
        comment: root.id,
        thread: root.id,
        repository: 'Irisity/plans',
        document: 'plan.md',
        documentId,
        revision: 1,
        lines: [5, 5],
        anchor: 'placed',
        quote: 'Results go to the store.',
        author: { name: 'Anna', kind: 'human' },
        sentToAgent: true,
        reviewer_text: 'About Results go to the store.',
      },
    ]);
  });

  it('carries a comment on an older revision to the latest, and its event names the latest lines', () => {
    publishPlan(`# Intro\n\nNew text.\n\n${PLAN}`);

    const root = comment('Results go to the store.', anna, 1);

    expect(store.anchorsOf(root.id).map((a) => [a.revision, a.lines])).toEqual([
      [1, { start: 5, end: 5 }],
      [2, { start: 9, end: 9 }],
    ]);
    expect(events('comment.created')[0].payload).toMatchObject({ revision: 2, lines: [9, 9] });
  });

  it('refuses a selection that the revision does not hold', () => {
    const error = refusal(() =>
      comments.createRoot(anna, reviewId, {
        documentId,
        revision: 1,
        body: 'x',
        sentToAgent: false,
        selection: { quote: 'not in the plan', prefix: '', suffix: '', offset: 0 },
      }),
    );
    expect([error.kind, error.param]).toEqual(['invalid', 'anchor.quote']);
  });

  it('refuses a revision the document lacks', () => {
    const error = refusal(() => comment('Results go to the store.', anna, 7));
    expect([error.kind, error.param]).toEqual(['invalid', 'revision']);
  });

  it('refuses a thread from the agent', () => {
    expect(refusal(() => comment('Results go to the store.', agent)).kind).toBe('forbidden');
  });

  it('refuses a blank comment, and one over the size limit', () => {
    const blank = refusal(() =>
      comments.createRoot(anna, reviewId, {
        documentId,
        revision: 1,
        body: '  ',
        sentToAgent: false,
        selection: selection(PLAN, 'Nothing else.'),
      }),
    );
    expect(blank.kind).toBe('invalid');
    const large = refusal(() =>
      comments.createRoot(anna, reviewId, {
        documentId,
        revision: 1,
        body: 'é'.repeat(MAX_COMMENT_BYTES / 2 + 1),
        sentToAgent: false,
        selection: selection(PLAN, 'Nothing else.'),
      }),
    );
    expect(large.kind).toBe('too-large');
  });

  it('refuses a comment on a closed review', () => {
    store.setReviewState(reviewId, 'closed');
    expect(refusal(() => comment()).kind).toBe('review-closed');
  });
});

describe('replies', () => {
  it("records which event the agent's reply answers, and never sends it to the agent", () => {
    const root = comment();
    const seq = events('comment.created')[0].seq;

    const reply = comments.reply(agent, root.id, {
      body: 'I will change it.',
      sentToAgent: true,
      seq,
    });

    expect(reply).toMatchObject({ threadId: root.id, answersSeq: seq, sentToAgent: false });
    expect(events('comment.created')[1].payload).toMatchObject({
      comment: reply.id,
      thread: root.id,
      quote: 'Results go to the store.',
      author: { name: 'Anna', kind: 'agent' },
    });
  });

  it('puts a reply to a reply in the same thread', () => {
    const root = comment();
    const first = comments.reply(bo, root.id, { body: 'Agreed.', sentToAgent: false });
    const second = comments.reply(anna, first.id, { body: 'Thanks.', sentToAgent: false });
    expect(second.threadId).toBe(root.id);
  });

  it('refuses an agent reply without an event, or with an event about another thread', () => {
    const root = comment();
    const other = comment('Nothing else.');
    const otherSeq = events('comment.created').find((e) => e.payload.comment === other.id)!.seq;

    expect(
      refusal(() => comments.reply(agent, root.id, { body: 'x', sentToAgent: false })).param,
    ).toBe('seq');
    expect(
      refusal(() =>
        comments.reply(agent, root.id, { body: 'x', sentToAgent: false, seq: otherSeq }),
      ).param,
    ).toBe('seq');
  });

  it('refuses a sequence number from a person', () => {
    const root = comment();
    const error = refusal(() =>
      comments.reply(bo, root.id, { body: 'x', sentToAgent: false, seq: 1 }),
    );
    expect(error.param).toBe('seq');
  });

  it('says that a reviewer deleted the comment a reply answers', () => {
    const root = comment();
    const seq = events('comment.created')[0].seq;
    comments.delete(anna, root.id);

    const error = refusal(() =>
      comments.reply(agent, root.id, { body: 'x', sentToAgent: false, seq }),
    );

    expect(error.kind).toBe('comment-deleted');
    expect(
      refusal(() => comments.reply(bo, 'c_none', { body: 'x', sentToAgent: false })).kind,
    ).toBe('comment-not-found');
  });
});

describe('editing and deleting', () => {
  it('lets the writer edit a comment until someone replies after it', () => {
    const root = comment();

    comments.edit(anna, root.id, 'Edited text.');
    comments.reply(bo, root.id, { body: 'Seen.', sentToAgent: false });

    expect(events('comment.updated')[0].payload).toMatchObject({ reviewer_text: 'Edited text.' });
    expect(refusal(() => comments.edit(anna, root.id, 'Again.')).kind).toBe('replied');
    expect(refusal(() => comments.delete(anna, root.id)).kind).toBe('replied');
  });

  it('lets the writer edit the last reply of a thread, but not one with a reply after it', () => {
    const root = comment();
    const first = comments.reply(bo, root.id, { body: 'One.', sentToAgent: false });
    const second = comments.reply(bo, root.id, { body: 'Two.', sentToAgent: false });

    expect(comments.edit(bo, second.id, 'Two, edited.').body).toBe('Two, edited.');
    expect(refusal(() => comments.edit(bo, first.id, 'One, edited.')).kind).toBe('replied');
  });

  it('refuses an edit or delete by anyone but the writer, the agent included', () => {
    const root = comment();
    expect(refusal(() => comments.edit(bo, root.id, 'x')).kind).toBe('forbidden');
    expect(refusal(() => comments.delete(bo, root.id)).kind).toBe('forbidden');
    expect(refusal(() => comments.edit(agent, root.id, 'x')).kind).toBe('forbidden');
  });

  it("refuses the author's edit of the agent's reply, though both act as the same user", () => {
    const root = comment();
    const seq = events('comment.created')[0].seq;
    const reply = comments.reply(agent, root.id, { body: 'Planned.', sentToAgent: false, seq });
    expect(refusal(() => comments.edit(anna, reply.id, 'x')).kind).toBe('forbidden');
  });

  it('deletes a root with its anchors, and the event keeps its last text and quote', () => {
    const root = comment();

    comments.delete(anna, root.id);

    expect(store.getComment(root.id)).toBeUndefined();
    expect(store.anchorsOf(root.id)).toEqual([]);
    expect(events('comment.deleted')[0].payload).toMatchObject({
      comment: root.id,
      quote: 'Results go to the store.',
      reviewer_text: 'About Results go to the store.',
    });
  });
});

describe('resolving and reopening', () => {
  it('resolves the thread that holds a reply, and records who resolved it', () => {
    const root = comment();
    const reply = comments.reply(bo, root.id, { body: 'Done?', sentToAgent: false });

    comments.resolve(agent, reply.id);

    expect(store.getComment(root.id)).toMatchObject({
      state: 'resolved',
      resolvedBy: anna.user.id,
    });
    expect(events('comment.resolved')[0].payload).toMatchObject({
      comment: root.id,
      by: { name: 'Anna', kind: 'agent' },
    });
  });

  it('writes no event for resolving a resolved thread', () => {
    const root = comment();
    comments.resolve(bo, root.id);
    comments.resolve(bo, root.id);
    expect(events('comment.resolved')).toHaveLength(1);
  });

  it('refuses a reopen by the agent', () => {
    const root = comment();
    comments.resolve(bo, root.id);
    expect(refusal(() => comments.reopen(agent, root.id)).kind).toBe('forbidden');
  });

  it('resolves and reopens a thread on a closed review', () => {
    const root = comment();
    store.setReviewState(reviewId, 'closed');

    comments.resolve(bo, root.id);
    expect(store.getComment(root.id)?.state).toBe('resolved');
    comments.reopen(bo, root.id);
    expect(store.getComment(root.id)?.state).toBe('open');
    expect(events('comment.resolved')).toHaveLength(1);
    expect(events('comment.reopened')).toHaveLength(1);
  });

  it('carries a reopened thread through the revisions published while it was resolved', () => {
    const root = comment();
    comments.resolve(bo, root.id);
    publishPlan(`# Intro\n\n${PLAN}`);
    expect(store.anchorsOf(root.id)).toHaveLength(1);

    comments.reopen(bo, root.id);

    expect(store.anchorsOf(root.id).map((a) => [a.revision, a.lines])).toEqual([
      [1, { start: 5, end: 5 }],
      [2, { start: 7, end: 7 }],
    ]);
    expect(events('comment.reopened')[0].payload).toMatchObject({ revision: 2, lines: [7, 7] });
  });
});

describe('re-anchoring on publish', () => {
  it('gives every open thread an anchor on the new revision, and none to a resolved one', () => {
    const open = comment();
    const resolved = comment('Nothing else.');
    comments.resolve(bo, resolved.id);

    publishPlan(PLAN.replace('# Plan', '# The plan'));

    expect(store.anchorsOf(open.id).map((a) => a.revision)).toEqual([1, 2]);
    expect(store.anchorsOf(resolved.id).map((a) => a.revision)).toEqual([1]);
  });

  it("follows the agent's hint for text it rewrote", () => {
    const root = comment();
    const edited = PLAN.replace('Results go to the store.', 'Results go to **SQLite**.');

    publishPlan(edited, new Map([[root.id, { quote: 'Results go to **SQLite**.' }]]));

    expect(store.anchorsOf(root.id)[1].anchor).toMatchObject({
      status: 'moved',
      quote: 'Results go to SQLite.',
    });
  });

  it('retries an orphaned comment on later revisions without approximate matching', () => {
    const root = comment();
    publishPlan(PLAN.replace('Results go to the store.', 'Something else.'));
    publishPlan(PLAN.replace('Results go to the store.', 'Results go to the stores.'));
    publishPlan(PLAN);

    expect(store.anchorsOf(root.id).map((a) => a.anchor.status)).toEqual([
      'placed',
      'orphaned',
      'orphaned',
      'placed',
    ]);
  });

  it('refuses a hint for a comment the review lacks, and publishes nothing', () => {
    expect(() => publishPlan(`${PLAN}\nMore.`, new Map([['c_none', 'removed']]))).toThrow(
      /no thread c_none/,
    );
    expect(store.latestRevisionNumber(documentId)).toBe(1);
  });

  it('refuses a hint for a thread of another review, and publishes nothing to this one', () => {
    const root = comment();
    const other = publishFile({
      newReview: true,
      files: [{ repository: 'Irisity/plans', path: 'other.md', content: 'Other.' }],
    });
    const otherDocument = other.files[0].documentId;

    let refused: unknown;
    try {
      publishFile({
        reviewId: other.review.id,
        newReview: false,
        files: [{ repository: 'Irisity/plans', path: 'other.md', content: 'Changed.' }],
        anchors: new Map<string, AnchorHint>([[root.id, 'removed']]),
      });
    } catch (error) {
      refused = error;
    }

    expect(refused).toBeInstanceOf(PublishError);
    expect(refused).toMatchObject({ kind: 'unknown-comment', commentId: root.id });
    expect((refused as PublishError).message).toContain(root.id);
    expect(store.latestRevisionNumber(otherDocument)).toBe(1);
  });

  it('refuses a hint that names a reply', () => {
    const root = comment();
    const reply = comments.reply(bo, root.id, { body: 'x', sentToAgent: false });
    expect(() => publishPlan(`${PLAN}\nMore.`, new Map([[reply.id, 'removed']]))).toThrow(
      /no thread/,
    );
  });
});
