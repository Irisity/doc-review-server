import { describe, expect, it } from 'vitest';
import type { CommentAnchor, CommentEntry, CommentThread, Me } from './api';
import {
  authorName,
  canChange,
  commentBytes,
  mentionsAgent,
  openThreadCounts,
  replyGoesToAgentByDefault,
  threadsOnRevision,
} from './comments';

const ME: Me = { id: 'u-me', name: 'Me' };
const human = (id: string) => ({ id, name: id, kind: 'human' as const });
const AGENT = { id: 'u-me', name: 'Claude Code', kind: 'agent' as const };

function entry(id: string, author: CommentEntry['author'] = human('u-me')): CommentEntry {
  return {
    id,
    author,
    body: id,
    sentToAgent: false,
    createdAt: '2026-12-03T10:00:00Z',
    updatedAt: '2026-12-03T10:00:00Z',
  };
}

function anchor(revision: number, status: CommentAnchor['status'] = 'placed'): CommentAnchor {
  return { revision, status, quote: 'q', prefix: '', suffix: '' };
}

function thread(overrides: Partial<CommentThread> = {}): CommentThread {
  return {
    ...entry('t1'),
    documentId: 'doc',
    state: 'open',
    anchors: [anchor(1)],
    replies: [],
    ...overrides,
  };
}

describe('authorName', () => {
  it("shows a person's own name, and Agent for the agent", () => {
    expect(authorName(human('Anna'))).toBe('Anna');
    expect(authorName(AGENT)).toBe('Agent');
  });
});

describe('mentionsAgent', () => {
  it('finds @agent as a word, in any case', () => {
    expect(mentionsAgent('@agent please look')).toBe(true);
    expect(mentionsAgent('Thoughts, @Agent?')).toBe(true);
  });

  it('ignores an address or a longer name that only contains it', () => {
    expect(mentionsAgent('mail me@agent.example')).toBe(false);
    expect(mentionsAgent('ask @agents later')).toBe(false);
    expect(mentionsAgent('no mention here')).toBe(false);
  });
});

describe('replyGoesToAgentByDefault', () => {
  it('ticks when the agent wrote the last comment of the thread', () => {
    expect(replyGoesToAgentByDefault(thread({ replies: [entry('r1', AGENT)] }))).toBe(true);
  });

  it('ticks on a reply to a root comment the agent wrote', () => {
    expect(replyGoesToAgentByDefault(thread({ author: AGENT }))).toBe(true);
  });

  it('stays unticked when a person replied after the agent', () => {
    const replies = [entry('r1', AGENT), entry('r2', human('u-other'))];
    expect(replyGoesToAgentByDefault(thread({ replies }))).toBe(false);
  });

  it('stays unticked on a thread with no agent message', () => {
    expect(replyGoesToAgentByDefault(thread())).toBe(false);
  });
});

describe('canChange', () => {
  it('lets the signed-in person change their own root comment while it has no replies', () => {
    const t = thread();
    expect(canChange(t, t, 0, ME)).toBe(true);
  });

  it('refuses once anyone has replied after the comment', () => {
    const t = thread({ replies: [entry('r1', human('u-other'))] });
    expect(canChange(t, t, 0, ME)).toBe(false);
  });

  it('allows the last reply and refuses an earlier one', () => {
    const t = thread({ replies: [entry('r1'), entry('r2')] });
    expect(canChange(t, t.replies[0], 1, ME)).toBe(false);
    expect(canChange(t, t.replies[1], 2, ME)).toBe(true);
  });

  it("refuses another person's comment, the agent's, and everything without a sign-in", () => {
    const theirs = thread({ author: human('u-other') });
    expect(canChange(theirs, theirs, 0, ME)).toBe(false);
    // The agent acts with the author's user id, but its comments are not the author's.
    const agents = thread({ author: AGENT });
    expect(canChange(agents, agents, 0, ME)).toBe(false);
    const mine = thread();
    expect(canChange(mine, mine, 0, null)).toBe(false);
  });
});

describe('commentBytes', () => {
  it('counts UTF-8 bytes, not characters', () => {
    expect(commentBytes('abc')).toBe(3);
    expect(commentBytes('é')).toBe(2);
  });
});

describe('openThreadCounts', () => {
  it('counts only open threads, by document', () => {
    const counts = openThreadCounts([
      thread({ id: 'a', documentId: 'd1' }),
      thread({ id: 'b', documentId: 'd1' }),
      thread({ id: 'c', documentId: 'd1', state: 'resolved' }),
      thread({ id: 'd', documentId: 'd2' }),
    ]);
    expect([...counts]).toEqual([
      ['d1', 2],
      ['d2', 1],
    ]);
  });
});

describe('threadsOnRevision', () => {
  const threads = [
    thread({ id: 'here', anchors: [anchor(1), anchor(2)] }),
    thread({ id: 'gone', anchors: [anchor(1), anchor(2, 'orphaned')] }),
    thread({ id: 'older', anchors: [anchor(1)] }),
    thread({ id: 'other-doc', documentId: 'other', anchors: [anchor(2)] }),
    thread({ id: 'resolved', state: 'resolved', anchors: [anchor(2)] }),
  ];

  it('keeps the threads anchored on the revision, with orphaned ones apart', () => {
    const { anchored, orphaned } = threadsOnRevision(threads, 'doc', 2, false);
    expect(anchored.map((t) => t.thread.id)).toEqual(['here']);
    expect(anchored[0].anchor.revision).toBe(2);
    expect(orphaned.map((t) => t.thread.id)).toEqual(['gone']);
  });

  it('adds resolved threads when asked', () => {
    const { anchored } = threadsOnRevision(threads, 'doc', 2, true);
    expect(anchored.map((t) => t.thread.id)).toEqual(['here', 'resolved']);
  });
});
