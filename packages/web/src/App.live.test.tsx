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
    const match = /^\/api\/v1\/reviews\/r1\/documents\/plan\/revisions\/(\d+)$/.exec(url);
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
    expect(await screen.findByText(/You're reading an older revision/)).toBeTruthy();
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
    await within(card).findByRole('button', { name: 'Edit' });
    expect(screen.queryByRole('button', { name: 'Update the docs' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show more actions' })).toBeNull();
  });

  it('says in the notice bar what Update the docs did', async () => {
    const server = fakeServer({ answerWrite: () => new Response(null, { status: 202 }) });
    await openPage(server);
    fireEvent.click(await screen.findByRole('button', { name: 'Update the docs' }));
    expect((await screen.findByRole('status')).textContent).toContain(
      'The agent will update the documents',
    );
    expect(server.writes).toEqual(['/api/v1/reviews/r1/publish-requests']);
  });

  it("drops the update notice once the agent's new revision arrives", async () => {
    const server = fakeServer({ answerWrite: () => new Response(null, { status: 202 }) });
    const stream = await openPage(server);
    fireEvent.click(await screen.findByRole('button', { name: 'Update the docs' }));
    await screen.findByRole('status');
    // A comment event leaves the notice up.
    stream.send({ v: 1, seq: 6, type: 'comment.created', review: 'r1', comment: 't1' });
    await act(async () => {});
    expect(screen.getByRole('status').textContent).toContain('The agent will update');

    stream.send({ v: 1, seq: 7, type: 'revision.published', review: 'r1' });

    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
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
        'This review is closed. You can still read it, but nobody can add or change comments.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Update the docs' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show more actions' })).toBeNull();
  });
});
