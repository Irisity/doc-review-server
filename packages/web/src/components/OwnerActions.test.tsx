import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { PlannedChanges } from '../lib/comments';
import { OwnerActions } from './OwnerActions';

interface Sent {
  method: string;
  url: string;
  contentType: string | null;
  body: unknown;
}

/** A server that records each request and answers it with `answer`. */
function fakeServer(answer: () => Response | Promise<Response>) {
  const sent: Sent[] = [];
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    sent.push({
      method: init?.method ?? 'GET',
      url: String(input),
      contentType: new Headers(init?.headers).get('content-type'),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    return answer();
  });
  return { fetchFn: fetchFn as unknown as typeof fetch, sent };
}

const ONE_PLANNED: PlannedChanges = { waiting: 1, requested: 0 };

function show(
  server: ReturnType<typeof fakeServer>,
  plannedChanges: PlannedChanges | null = ONE_PLANNED,
  onRequested: () => Promise<void> = vi.fn(async () => {}),
) {
  const onNotice = vi.fn();
  const onClosed = vi.fn();
  render(
    <OwnerActions
      reviewId="r1"
      fetchFn={server.fetchFn}
      onNotice={onNotice}
      onClosed={onClosed}
      onRequested={onRequested}
      plannedChanges={plannedChanges}
    />,
  );
  return { onNotice, onClosed, onRequested };
}

const forbidden = () =>
  Response.json(
    { title: 'Not allowed', detail: "Only the review's author can close it." },
    { status: 403 },
  );

describe('Update the docs', () => {
  it('stays off while the agent plans no change', () => {
    show(
      fakeServer(() => new Response(null, { status: 202 })),
      { waiting: 0, requested: 0 },
    );
    const button = screen.getByRole('button', { name: 'Update the docs' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.title).toMatch(/plans no change yet/);
  });

  it('stays off once the author asked for every planned change', () => {
    show(
      fakeServer(() => new Response(null, { status: 202 })),
      { waiting: 0, requested: 2 },
    );
    const button = screen.getByRole('button', { name: 'Update the docs' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.title).toMatch(/making the changes you asked for/);
  });

  it('stays on while the page cannot tell what the agent plans', () => {
    show(
      fakeServer(() => new Response(null, { status: 202 })),
      null,
    );
    const button = screen.getByRole('button', { name: 'Update the docs' }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
  });

  it('asks for an update with a JSON body, and says the agent will update the documents', async () => {
    const server = fakeServer(() => new Response(null, { status: 202 }));
    const { onNotice } = show(server);
    fireEvent.click(screen.getByRole('button', { name: 'Update the docs' }));
    await waitFor(() => expect(onNotice).toHaveBeenCalled());
    expect(server.sent).toEqual([
      {
        method: 'POST',
        url: '/api/v1/reviews/r1/publish-requests',
        contentType: 'application/json',
        body: {},
      },
    ]);
    expect(onNotice).toHaveBeenCalledWith(
      'The agent will update the documents and publish each one it changes.',
    );
  });

  it("shows the server's reason when the request fails", async () => {
    const server = fakeServer(() =>
      Response.json(
        { title: 'Review closed', detail: 'The review is closed, so it takes no update.' },
        { status: 409 },
      ),
    );
    const { onNotice } = show(server);
    fireEvent.click(screen.getByRole('button', { name: 'Update the docs' }));
    await waitFor(() =>
      expect(onNotice).toHaveBeenCalledWith(
        'The update request failed. The review is closed, so it takes no update.',
      ),
    );
  });

  it('turns the button off while the request runs and the page rereads the review', async () => {
    let answer!: (response: Response) => void;
    let reread!: () => void;
    const server = fakeServer(() => new Promise((resolve) => (answer = resolve)));
    const onRequested = vi.fn(() => new Promise<void>((resolve) => (reread = resolve)));
    show(server, ONE_PLANNED, onRequested);
    const button = screen.getByRole('button', { name: 'Update the docs' }) as HTMLButtonElement;
    fireEvent.click(button);
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(server.sent).toHaveLength(1);
    await act(async () => answer(new Response(null, { status: 202 })));
    expect(onRequested).toHaveBeenCalledTimes(1);
    expect(button.disabled).toBe(true);
    await act(async () => reread());
    expect(button.disabled).toBe(false);
  });

  it('leaves the review unread when the request fails', async () => {
    const { onNotice, onRequested } = show(fakeServer(forbidden));
    fireEvent.click(screen.getByRole('button', { name: 'Update the docs' }));
    await waitFor(() => expect(onNotice).toHaveBeenCalled());
    expect(onRequested).not.toHaveBeenCalled();
  });
});

describe('Close review', () => {
  it('sits in the ⋯ menu, closes the review with a JSON body, and has the page read it again', async () => {
    const server = fakeServer(() => Response.json({ id: 'r1', state: 'closed' }));
    const { onClosed, onNotice } = show(server);
    expect(screen.queryByRole('button', { name: 'Close review' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show more actions' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close review' }));
    await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1));
    expect(server.sent).toEqual([
      {
        method: 'POST',
        url: '/api/v1/reviews/r1/close',
        contentType: 'application/json',
        body: {},
      },
    ]);
    expect(onNotice).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Close review' })).toBeNull();
  });

  it("shows the server's reason when closing fails, and leaves the review as it is", async () => {
    const server = fakeServer(forbidden);
    const { onClosed, onNotice } = show(server);
    fireEvent.click(screen.getByRole('button', { name: 'Show more actions' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close review' }));
    await waitFor(() =>
      expect(onNotice).toHaveBeenCalledWith(
        "The review couldn't be closed. Only the review's author can close it.",
      ),
    );
    expect(onClosed).not.toHaveBeenCalled();
  });
});
