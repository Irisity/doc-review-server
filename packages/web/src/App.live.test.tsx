import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fakeEventStreams } from '../test/fake-event-stream';
import { App } from './App';
import type { CommentThread, Me, Review } from './lib/api';

const AUTHOR: Me = { id: 'u-author', name: 'Ada' };
const REVIEWER: Me = { id: 'u-reviewer', name: 'Rui' };

const CONTENT: Record<number, string> = {
  1: '# First draft\n\nNew words here.\n',
  2: '# Second draft\n\nNew words here.\n',
};

function review(overrides: Partial<Review> = {}): Review {
  return {
    id: 'r1',
    title: 'Milestone 2',
    state: 'open',
    owner: AUTHOR,
    documents: [
      {
        id: 'plan',
        repository: 'org/server',
        path: 'plan.md',
        revisions: [{ number: 1, publishedAt: '2026-12-02T09:05:00Z' }],
      },
    ],
    ...overrides,
  };
}

function thread(id: string): CommentThread {
  return {
    id,
    author: { ...REVIEWER, kind: 'human' },
    body: `Body of ${id}`,
    sentToAgent: true,
    createdAt: '2026-12-03T11:00:00Z',
    updatedAt: '2026-12-03T11:00:00Z',
    documentId: 'plan',
    state: 'open',
    anchors: [{ revision: 1, status: 'placed', quote: 'New words', prefix: '', suffix: ' here.' }],
    replies: [],
  };
}

/** A thread whose agent reply plans a change that the agent has not published yet. */
function plannedThread(id: string): CommentThread {
  return {
    ...thread(id),
    replies: [
      {
        id: `${id}-reply`,
        author: { ...AUTHOR, kind: 'agent' },
        body: 'valid-change: I will reword it. The change lands at the next update.',
        sentToAgent: false,
        plannedChange: true,
        createdAt: '2026-12-03T11:05:00Z',
        updatedAt: '2026-12-03T11:05:00Z',
      },
    ],
  };
}

/**
 * A server whose review and comments the test can change between reads. It
 * answers a write with `answerWrite`, which closes the review by default.
 */
function fakeServer(options: { me?: Me; answerWrite?: (url: string) => Response } = {}) {
  const state = { review: review(), threads: [] as CommentThread[], reviewFails: false };
  const reads = { me: 0, review: 0, comments: 0 };
  const writes: string[] = [];
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method && init.method !== 'GET') {
      writes.push(url);
      if (options.answerWrite) return options.answerWrite(url);
      state.review = { ...state.review, state: 'closed' };
      return Response.json({ id: 'r1', state: 'closed' });
    }
    if (url === '/api/v1/me') {
      reads.me += 1;
      return Response.json(options.me ?? AUTHOR);
    }
    if (url === '/api/v1/reviews/r1') {
      reads.review += 1;
      if (state.reviewFails) throw new TypeError('Failed to fetch');
      return Response.json(state.review);
    }
    if (url === '/api/v1/reviews/r1/comments') {
      reads.comments += 1;
      return Response.json({ threads: state.threads });
    }
    const match = /^\/api\/v1\/reviews\/r1\/documents\/[^/]+\/revisions\/(\d+)$/.exec(url);
    const number = Number(match?.[1]);
    return Response.json({ number, publishedAt: '', content: CONTENT[number] });
  });
  return { fetchFn: fetchFn as unknown as typeof fetch, state, reads, writes };
}

async function openPage(server: ReturnType<typeof fakeServer>, path = '/r/r1') {
  const events = fakeEventStreams();
  window.history.replaceState(null, '', path);
  render(<App fetchFn={server.fetchFn} eventSource={events.EventSource} />);
  await screen.findByRole('article', { name: 'Document' });
  await waitFor(() => expect(server.reads.comments).toBeGreaterThan(0));
  return events.latest();
}

describe('live updates on the review page', () => {
  it('says on a thread whether the agent has picked up its comment', async () => {
    const server = fakeServer();
    server.state.threads = [{ ...thread('t1'), awaitingAgent: 5 }];
    const stream = await openPage(server);
    const card = await screen.findByRole('region', { name: /on "New words"/ });
    const since = new Date().toISOString();

    stream.send({ v: 1, type: 'agent.status', review: 'r1', watching: false, since });
    stream.send({ v: 1, type: 'agent.received', review: 'r1', upTo: 4 });
    expect(card.textContent).toContain("Waiting for the agent. It isn't watching this review now.");

    stream.send({ v: 1, type: 'agent.status', review: 'r1', watching: true, since });
    expect(card.textContent).toContain("Sent to the agent, which hasn't picked it up yet.");

    stream.send({ v: 1, type: 'agent.received', review: 'r1', upTo: 5 });
    expect(card.textContent).toContain('The agent has the comment and is writing a reply.');
  });

  it('says nothing about the agent on a thread that waits for nothing', async () => {
    const server = fakeServer();
    server.state.threads = [thread('t1')];
    const stream = await openPage(server);
    const card = await screen.findByRole('region', { name: /on "New words"/ });

    stream.send({ v: 1, type: 'agent.status', review: 'r1', watching: true, since: 'x' });
    stream.send({ v: 1, type: 'agent.received', review: 'r1', upTo: 9 });

    expect(card.textContent).not.toMatch(
      /agent has the comment|picked it up|Waiting for the agent/,
    );
  });

  it('shows a new comment when a comment event arrives', async () => {
    const server = fakeServer();
    const stream = await openPage(server);
    server.state.threads = [thread('t1')];
    stream.send({ v: 1, seq: 5, type: 'comment.created', review: 'r1', comment: 't1' });
    expect(await screen.findByRole('region', { name: /on "New words"/ })).toBeTruthy();
  });

  it('reads the review and the comments again when the stream reconnects', async () => {
    const server = fakeServer();
    const stream = await openPage(server);
    stream.open();
    server.state.review = review({ title: 'Milestone 2, renamed' });
    server.state.threads = [thread('t1')];
    stream.error();
    stream.open();
    expect(await screen.findByRole('heading', { name: 'Milestone 2, renamed' })).toBeTruthy();
    expect(await screen.findByRole('region', { name: /on "New words"/ })).toBeTruthy();
  });

  it('keeps the document on screen when reading the review again fails', async () => {
    const server = fakeServer();
    const stream = await openPage(server);
    const before = server.reads.review;
    server.state.reviewFails = true;

    stream.send({ v: 1, seq: 6, type: 'revision.published', review: 'r1' });

    await waitFor(() => expect(server.reads.review).toBeGreaterThan(before));
    expect(screen.getByRole('article', { name: 'Document' })).toBeTruthy();
    expect(screen.queryByText("The review can't be shown")).toBeNull();
  });

  it('keeps the revision in view when the agent publishes a newer one', async () => {
    const server = fakeServer();
    const stream = await openPage(server);
    await waitFor(() => expect(window.location.search).toBe('?document=plan&revision=1'));
    const [plan] = server.state.review.documents;
    server.state.review = review({
      documents: [
        {
          ...plan,
          revisions: [...plan.revisions, { number: 2, publishedAt: '2026-12-03T10:42:00Z' }],
        },
      ],
    });
    stream.send({ v: 1, seq: 6, type: 'revision.published', review: 'r1' });
    const banner = await screen.findByRole('status', { name: 'Newer revisions' });
    expect(banner.textContent).toContain('Revision 2 arrived while you read.');
    expect(screen.getByRole('heading', { name: 'First draft' })).toBeTruthy();
  });

  it('shows whether the agent watches once the first agent status arrives', async () => {
    const server = fakeServer();
    const stream = await openPage(server);
    expect(screen.queryByText(/^Agent /)).toBeNull();
    const since = new Date().toISOString();
    stream.send({ v: 1, type: 'agent.status', review: 'r1', watching: true, since });
    expect(screen.getByText(/^Agent watching since \S/)).toBeTruthy();
    stream.send({ v: 1, type: 'agent.status', review: 'r1', watching: false, since });
    expect(screen.getByText(/^Agent not watching since \S/)).toBeTruthy();
  });
});

describe("the author's actions on the review page", () => {
  it('offers Update the docs and the ⋯ menu to the review’s author', async () => {
    await openPage(fakeServer());
    expect(await screen.findByRole('button', { name: 'Update the docs' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show more actions' })).toBeTruthy();
  });

  it('offers neither to a reviewer who is not the author', async () => {
    const server = fakeServer({ me: REVIEWER });
    server.state.threads = [thread('t1')];
    await openPage(server);
    // Edit shows on the reviewer's own comment once the page knows who reads.
    const card = await screen.findByRole('region', { name: /on "New words"/ });
    fireEvent.click(card);
    await within(card).findByRole('button', { name: 'Edit' });
    expect(screen.queryByRole('button', { name: 'Update the docs' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show more actions' })).toBeNull();
  });

  it('says in the notice bar what Update the docs did', async () => {
    const server = fakeServer({ answerWrite: () => new Response(null, { status: 202 }) });
    server.state.threads = [plannedThread('t1')];
    await openPage(server);
    fireEvent.click(await enabledUpdateButton());
    expect((await screen.findByRole('status')).textContent).toContain(
      'The agent will update the documents',
    );
    expect(server.writes).toEqual(['/api/v1/reviews/r1/publish-requests']);
  });

  it("drops the update notice once the agent's new revision arrives", async () => {
    const server = fakeServer({ answerWrite: () => new Response(null, { status: 202 }) });
    server.state.threads = [plannedThread('t1')];
    const stream = await openPage(server);
    fireEvent.click(await enabledUpdateButton());
    await screen.findByRole('status');
    // A comment event leaves the notice up.
    stream.send({ v: 1, seq: 6, type: 'comment.created', review: 'r1', comment: 't1' });
    await act(async () => {});
    expect(screen.getByRole('status').textContent).toContain('The agent will update');

    stream.send({ v: 1, seq: 7, type: 'revision.published', review: 'r1' });

    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });

  it('keeps the update notice while the author opens another document', async () => {
    const server = fakeServer({ answerWrite: () => new Response(null, { status: 202 }) });
    server.state.review = review({
      documents: [
        ...review().documents,
        {
          id: 'notes',
          repository: 'org/server',
          path: 'notes.md',
          revisions: [{ number: 1, publishedAt: '2026-12-02T09:06:00Z' }],
        },
      ],
    });
    server.state.threads = [plannedThread('t1')];
    await openPage(server);
    fireEvent.click(await enabledUpdateButton());
    await screen.findByRole('status');

    const list = screen.getByRole('navigation', { name: 'Documents in this review' });
    fireEvent.click(within(list).getByRole('button', { name: /notes\.md/ }));
    await waitFor(() => expect(window.location.search).toContain('document=notes'));

    expect(screen.getByRole('status').textContent).toContain('The agent will update');
  });

  it('keeps Update the docs off until a reply of the agent plans a change', async () => {
    const server = fakeServer();
    server.state.threads = [thread('t1')];
    const stream = await openPage(server);
    const button = (await screen.findByRole('button', {
      name: 'Update the docs',
    })) as HTMLButtonElement;
    expect(button.disabled).toBe(true);

    server.state.threads = [plannedThread('t1')];
    stream.send({ v: 1, seq: 6, type: 'comment.created', review: 'r1', comment: 't1-reply' });

    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it('turns Update the docs off after the click, until a reply plans another change', async () => {
    const server = fakeServer({
      answerWrite: () => {
        server.state.review = review({ updateRequestedAt: '2026-12-03T11:10:00Z' });
        return new Response(null, { status: 202 });
      },
    });
    server.state.threads = [plannedThread('t1')];
    const stream = await openPage(server);
    const button = await enabledUpdateButton();

    fireEvent.click(button);
    await screen.findByRole('status');
    await waitFor(() => expect(button.disabled).toBe(true));
    expect(button.title).toMatch(/making the changes you asked for/);

    const later = plannedThread('t2');
    later.replies[0].createdAt = '2026-12-03T11:20:00Z';
    server.state.threads = [plannedThread('t1'), later];
    stream.send({ v: 1, seq: 8, type: 'comment.created', review: 'r1', comment: 't2-reply' });

    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it("turns Update the docs off when the author's request came from another tab", async () => {
    const server = fakeServer();
    server.state.threads = [plannedThread('t1')];
    const stream = await openPage(server);
    const button = await enabledUpdateButton();

    server.state.review = review({ updateRequestedAt: '2026-12-03T11:10:00Z' });
    stream.send({ v: 1, seq: 7, type: 'publish.requested', review: 'r1' });

    await waitFor(() => expect(button.disabled).toBe(true));
  });

  it('turns Update the docs off again once the agent publishes the planned change', async () => {
    const server = fakeServer();
    server.state.threads = [plannedThread('t1')];
    const stream = await openPage(server);
    const button = await enabledUpdateButton();

    const [plan] = server.state.review.documents;
    server.state.review = review({
      documents: [
        {
          ...plan,
          revisions: [...plan.revisions, { number: 2, publishedAt: '2026-12-03T11:30:00Z' }],
        },
      ],
    });
    stream.send({ v: 1, seq: 7, type: 'revision.published', review: 'r1' });

    await waitFor(() => expect(button.disabled).toBe(true));
  });

  it('closes the review from the ⋯ menu, and then shows it read-only', async () => {
    const server = fakeServer();
    await openPage(server);
    fireEvent.click(await screen.findByRole('button', { name: 'Show more actions' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close review' }));
    expect(await screen.findByText(/This review is closed\./)).toBeTruthy();
    expect(server.writes).toEqual(['/api/v1/reviews/r1/close']);
    expect(screen.getByText('Closed')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Update the docs' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show more actions' })).toBeNull();
  });

  it('shows a closed review read-only, without the author’s actions', async () => {
    const server = fakeServer();
    server.state.review = review({ state: 'closed' });
    await openPage(server);
    // The page learns who reads from /me, and must still hide the author's actions then.
    await waitFor(() => expect(server.reads.me).toBe(1));
    await act(async () => {});
    expect(
      screen.getByText(
        'This review is closed. You can still read it and resolve threads, but nobody can add or change comments.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Update the docs' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show more actions' })).toBeNull();
  });
});

/** The Update the docs button, once the page has found a planned change. */
async function enabledUpdateButton(): Promise<HTMLButtonElement> {
  const button = (await screen.findByRole('button', {
    name: 'Update the docs',
  })) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  return button;
}
