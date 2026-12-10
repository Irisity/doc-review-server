import { markdownFormat, VERSION } from '@doc-review/core';
import type { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import type { SignInProvider } from '../src/provider';
import { Store } from '../src/store';
import type { User } from '../src/user';

// The event stream, the wait endpoint, closing a review and asking for an
// update, with a fake sign-in provider acting as several reviewers. A browser
// request names its user in the X-Test-User header, and the author's browser
// is the user named "author".

const TOKEN = 'test-agent-token';
const author: User = { id: 'fake:author', name: 'author' };

const fakeProvider: SignInProvider = {
  name: 'fake',
  author,
  identify: (request) => {
    const id = request.headers.get('x-test-user');
    return id ? { id: `fake:${id}`, name: id } : null;
  },
};

const PLAN = '# Plan\n\nThe probe runs every 30 seconds.\n\nResults go to the store.\n';

let store: Store;
let app: Hono;
let reviewId: string;
let documentId: string;
let streams: Stream[];

function headers(as: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    ...(as === 'agent'
      ? { Authorization: `Bearer ${TOKEN}`, 'Doc-Review-Client': VERSION }
      : { 'X-Test-User': as }),
    ...extra,
  };
}

function send(method: string, path: string, as = 'author', body?: unknown): Promise<Response> {
  return Promise.resolve(
    app.request(path, {
      method,
      headers: headers(as, method === 'GET' ? {} : { 'Content-Type': 'application/json' }),
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }),
  );
}

function anchorOf(quote: string) {
  const { text } = markdownFormat.render(PLAN).rendered;
  const at = text.indexOf(quote);
  return { quote, prefix: text.slice(0, at), suffix: text.slice(at + quote.length), offset: at };
}

async function comment(as = 'anna', sentToAgent = true, body = 'Why so often?'): Promise<string> {
  const response = await send('POST', `/api/v1/reviews/${reviewId}/comments`, as, {
    documentId,
    revision: 1,
    body,
    sentToAgent,
    anchor: anchorOf('every 30 seconds'),
  });
  expect(response.status, await response.clone().text()).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

async function publishPlan(content: string) {
  const response = await send('POST', '/api/v1/publish', 'agent', {
    files: [{ repository: 'Irisity/plans', path: 'plan.md', content }],
  });
  expect(response.status).toBe(200);
  return (await response.json()) as {
    review: { id: string };
    files: { documentId: string }[];
  };
}

/** Publish a new revision of the plan to the review, which reopens it when closed. */
async function reopenWithPublish() {
  const response = await send('POST', '/api/v1/publish', 'agent', {
    review: reviewId,
    files: [{ repository: 'Irisity/plans', path: 'plan.md', content: `${PLAN}\nMore.\n` }],
  });
  expect(response.status).toBe(200);
  expect(store.getReview(reviewId)?.state).toBe('open');
}

interface Message {
  id?: string;
  data?: Record<string, unknown>;
  comment?: string;
}

interface Stream {
  response: Response;
  /** The next message, or null when the stream ended. */
  next(): Promise<Message | null>;
  close(): Promise<void>;
}

/** Open the event stream as a browser user, or with `as: 'agent'` as the agent's watch. */
async function openStream(
  as = 'author',
  extra: Record<string, string> = {},
  query = '',
): Promise<Stream> {
  const response = await Promise.resolve(
    app.request(`/api/v1/reviews/${reviewId}/events${query}`, { headers: headers(as, extra) }),
  );
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const stream: Stream = {
    response,
    async next() {
      for (;;) {
        const end = buffer.indexOf('\n\n');
        if (end >= 0) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const message: Message = {};
          for (const line of block.split('\n')) {
            if (line.startsWith('data: ')) message.data = JSON.parse(line.slice(6));
            else if (line.startsWith('id: ')) message.id = line.slice(4);
            else if (line.startsWith(':')) message.comment = line.slice(1).trim();
          }
          return message;
        }
        const { done, value } = await reader.read();
        if (done) return null;
        buffer += decoder.decode(value, { stream: true });
      }
    },
    close: () => reader.cancel(),
  };
  streams.push(stream);
  return stream;
}

/** The next message that carries an event, skipping keepalives and position markers. */
async function nextEvent(stream: Stream): Promise<Message | null> {
  for (;;) {
    const message = await stream.next();
    if (!message || message.data) return message;
  }
}

beforeEach(async () => {
  streams = [];
  store = new Store(':memory:');
  app = createApp({
    provider: fakeProvider,
    store,
    agentToken: TOKEN,
    baseUrl: 'http://127.0.0.1:6380',
    log: () => {},
  });
  const published = await publishPlan(PLAN);
  reviewId = published.review.id;
  documentId = published.files[0].documentId;
});

afterEach(async () => {
  for (const stream of streams) await stream.close().catch(() => {});
  store.close();
});

describe('the event stream in a browser', () => {
  it('starts with the agent status and how far the agent has read, then sends each new event with its sequence number as id', async () => {
    const stream = await openStream();
    expect(stream.response.headers.get('content-type')).toBe('text/event-stream');

    const status = await nextEvent(stream);
    expect(status?.data).toMatchObject({ v: 1, type: 'agent.status', watching: false });
    expect(status?.id).toBeUndefined();
    const received = await nextEvent(stream);
    expect(received?.data).toEqual({ v: 1, type: 'agent.received', review: reviewId, upTo: 0 });
    expect(received?.id).toBeUndefined();

    const id = await comment();
    const event = await nextEvent(stream);
    expect(event?.data).toMatchObject({ v: 1, type: 'comment.created', comment: id });
    expect(event?.id).toBe(String(event?.data?.seq));
  });

  it('marks where the stream starts with an id and no event', async () => {
    await comment();
    const head = store.lastSeq(reviewId);
    const stream = await openStream();
    await stream.next();
    await stream.next();

    expect(await stream.next()).toEqual({ id: String(head) });
  });

  it('sends a reconnecting browser only the events after its Last-Event-ID', async () => {
    const first = await comment('anna', true, 'First.');
    const missed = await comment('anna', true, 'Second.');
    const seqOfFirst = store.eventsAfter(reviewId, 0).find((e) => e.payload.comment === first)!.seq;

    const stream = await openStream('author', { 'Last-Event-ID': String(seqOfFirst) });
    await nextEvent(stream);
    await nextEvent(stream);

    expect((await nextEvent(stream))?.data).toMatchObject({ comment: missed });
  });

  it('sends every event, including those the agent never sees', async () => {
    const stream = await openStream();
    await nextEvent(stream);
    await nextEvent(stream);

    await comment('anna', false, 'Between us.');
    await publishPlan(PLAN.replace('30 seconds', 'minute'));

    expect((await nextEvent(stream))?.data).toMatchObject({
      type: 'comment.created',
      sentToAgent: false,
    });
    expect((await nextEvent(stream))?.data).toMatchObject({
      type: 'revision.published',
      revision: 2,
    });
  });

  it('sends a keepalive comment while nothing happens', async () => {
    app = createApp({
      provider: fakeProvider,
      store,
      agentToken: TOKEN,
      baseUrl: 'http://127.0.0.1:6380',
      log: () => {},
      keepaliveMs: 20,
    });
    const stream = await openStream();
    await stream.next();
    await stream.next();
    await stream.next();

    expect(await stream.next()).toEqual({ comment: 'keepalive' });
  });

  it('shows the agent as watching while its watch connection stays open', async () => {
    const page = await openStream();
    await nextEvent(page);
    await nextEvent(page);

    const watch = await openStream('agent');
    expect((await nextEvent(page))?.data).toMatchObject({ type: 'agent.status', watching: true });
    expect((await nextEvent(page))?.data).toMatchObject({
      type: 'agent.received',
      upTo: store.lastSeq(reviewId),
    });

    await watch.close();
    expect((await nextEvent(page))?.data).toMatchObject({ type: 'agent.status', watching: false });
  });

  it('rejects a Last-Event-ID that is not a sequence number', async () => {
    const bad = await Promise.resolve(
      app.request(`/api/v1/reviews/${reviewId}/events`, {
        headers: headers('author', { 'Last-Event-ID': 'abc' }),
      }),
    );

    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ invalidParams: [{ name: 'Last-Event-ID' }] });
  });

  it('answers 404 for an unknown review and 401 without a user', async () => {
    expect((await send('GET', '/api/v1/reviews/r_unknown/events')).status).toBe(404);
    const anonymous = await Promise.resolve(app.request(`/api/v1/reviews/${reviewId}/events`));
    expect(anonymous.status).toBe(401);
  });
});

describe("the agent's event stream", () => {
  it('sends only the events the agent acts on', async () => {
    const watch = await openStream('agent');

    await comment('anna', false, 'Between us.');
    await publishPlan(PLAN.replace('30 seconds', 'minute'));
    const sent = await comment('anna', true, 'For the agent.');

    expect((await nextEvent(watch))?.data).toMatchObject({
      type: 'comment.created',
      comment: sent,
    });
  });

  it('first replays the outstanding work, then what came after the cursor', async () => {
    const waiting = await comment('anna', true, 'Unanswered.');
    const cursor = store.lastSeq(reviewId);
    const after = await comment('anna', true, 'After the cursor.');

    const watch = await openStream(
      'agent',
      { 'Last-Event-ID': String(cursor) },
      '?outstanding=true',
    );

    expect((await nextEvent(watch))?.data).toMatchObject({ comment: waiting });
    expect((await nextEvent(watch))?.data).toMatchObject({ comment: after });
  });

  it('ends after it sends review.closed', async () => {
    const watch = await openStream('agent');

    expect((await send('POST', `/api/v1/reviews/${reviewId}/close`, 'agent', {})).status).toBe(200);

    expect((await nextEvent(watch))?.data).toMatchObject({ type: 'review.closed' });
    expect(await nextEvent(watch)).toBeNull();
  });

  it('answers 409 on a closed review with nothing new after the cursor', async () => {
    await send('POST', `/api/v1/reviews/${reviewId}/close`, 'agent', {});
    const response = await Promise.resolve(
      app.request(`/api/v1/reviews/${reviewId}/events`, { headers: headers('agent') }),
    );

    expect(response.status).toBe(409);
  });

  it('leaves out a close that a later publish undid, and keeps watching', async () => {
    const cursor = store.lastSeq(reviewId);
    await send('POST', `/api/v1/reviews/${reviewId}/close`, 'agent', {});
    await reopenWithPublish();
    const sent = await comment('anna', true, 'After the reopen.');

    const watch = await openStream('agent', { 'Last-Event-ID': String(cursor) });

    expect((await nextEvent(watch))?.data).toMatchObject({ comment: sent });
    await send('POST', `/api/v1/reviews/${reviewId}/close`, 'agent', {});
    expect((await nextEvent(watch))?.data).toMatchObject({ type: 'review.closed' });
    expect(await nextEvent(watch)).toBeNull();
  });

  it('sends a close that came after the cursor, then ends', async () => {
    const cursor = store.lastSeq(reviewId);
    await send('POST', `/api/v1/reviews/${reviewId}/close`, 'agent', {});

    const watch = await openStream('agent', { 'Last-Event-ID': String(cursor) });

    expect((await nextEvent(watch))?.data).toMatchObject({ type: 'review.closed' });
    expect(await nextEvent(watch)).toBeNull();
  });
});

describe('GET /api/v1/reviews/{id}/wait', () => {
  async function wait(query: string): Promise<{ status: number; body: Record<string, unknown> }> {
    const response = await send('GET', `/api/v1/reviews/${reviewId}/wait${query}`, 'agent');
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  it('returns the events the agent acts on after the given sequence number', async () => {
    const before = store.lastSeq(reviewId);
    await comment('anna', true, 'For the agent.');
    await comment('anna', false, 'Between us.');
    const sent = await comment('anna', true, 'For the agent too.');

    const { status, body } = await wait(`?after=${before + 1}&timeout=0`);

    expect(status).toBe(200);
    expect(body.events).toEqual([expect.objectContaining({ v: 1, comment: sent })]);
    expect(body.lastSeq).toBe(store.lastSeq(reviewId));
  });

  it('starts at the end of the log without a sequence number', async () => {
    await comment('anna', true, 'Before the wait.');

    const { body } = await wait('?timeout=0');

    expect(body).toEqual({ events: [], lastSeq: store.lastSeq(reviewId) });
  });

  it('waits for the next event when none is pending', async () => {
    const pending = wait(`?after=${store.lastSeq(reviewId)}&timeout=30`);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const sent = await comment();

    expect((await pending).body.events).toEqual([expect.objectContaining({ comment: sent })]);
  });

  it('returns no events once the timeout passes', async () => {
    const { status, body } = await wait(`?after=${store.lastSeq(reviewId)}&timeout=0`);

    expect(status).toBe(200);
    expect(body).toEqual({ events: [], lastSeq: store.lastSeq(reviewId) });
  });

  it('adds the outstanding work when asked', async () => {
    const waiting = await comment();

    const { body } = await wait(`?after=${store.lastSeq(reviewId)}&timeout=0&outstanding=true`);

    expect(body.events).toEqual([expect.objectContaining({ comment: waiting })]);
  });

  it('leaves out a close that a later publish undid', async () => {
    const cursor = store.lastSeq(reviewId);
    await send('POST', `/api/v1/reviews/${reviewId}/close`, 'agent', {});
    await reopenWithPublish();
    const sent = await comment('anna', true, 'After the reopen.');

    const { status, body } = await wait(`?after=${cursor}&timeout=0`);

    expect(status).toBe(200);
    expect(body.events).toEqual([expect.objectContaining({ comment: sent })]);
  });

  it('answers 409 on a closed review with nothing pending', async () => {
    await send('POST', `/api/v1/reviews/${reviewId}/close`, 'agent', {});

    expect((await wait(`?after=${store.lastSeq(reviewId)}&timeout=0`)).status).toBe(409);
  });

  it('holds back a resolve on a closed review until a publish reopens it', async () => {
    const sent = await comment();
    const cursor = store.lastSeq(reviewId);
    await send('POST', `/api/v1/reviews/${reviewId}/close`, 'agent', {});
    const closedAt = store.lastSeq(reviewId);
    const resolve = await send('POST', `/api/v1/comments/${sent}/resolve`, 'anna', {});
    expect(resolve.status).toBe(200);

    const before = await wait(`?after=${cursor}&timeout=0`);
    expect(before.body.events).toEqual([expect.objectContaining({ type: 'review.closed' })]);
    expect(before.body.lastSeq).toBe(closedAt);
    expect((await wait(`?after=${closedAt}&timeout=0`)).status).toBe(409);

    await reopenWithPublish();
    const after = await wait(`?after=${closedAt}&timeout=0`);
    expect(after.body.events).toEqual([
      expect.objectContaining({ type: 'comment.resolved', comment: sent }),
    ]);
  });

  it('requires the agent token', async () => {
    const response = await send('GET', `/api/v1/reviews/${reviewId}/wait?timeout=0`, 'anna');

    expect(response.status).toBe(401);
  });

  it('names each invalid parameter', async () => {
    const { status, body } = await wait('?after=-1&timeout=241&outstanding=yes');

    expect(status).toBe(400);
    expect((body.invalidParams as { name: string }[]).map((p) => p.name)).toEqual([
      'after',
      'timeout',
      'outstanding',
    ]);
  });

  it('shows the agent as watching while it waits', async () => {
    const page = await openStream();
    await nextEvent(page);
    await nextEvent(page);

    await wait(`?timeout=0`);

    expect((await nextEvent(page))?.data).toMatchObject({ type: 'agent.status', watching: true });
  });

  it('tells the page how far the agent has read, once a wait answers', async () => {
    const page = await openStream();
    await nextEvent(page);
    await nextEvent(page);
    await comment();

    await wait(`?after=0&timeout=0`);

    const events = [await nextEvent(page), await nextEvent(page), await nextEvent(page)];
    expect(events.map((event) => event?.data)).toContainEqual({
      v: 1,
      type: 'agent.received',
      review: reviewId,
      upTo: store.lastSeq(reviewId),
    });
  });
});

describe('GET /api/v1/reviews/{id}', () => {
  async function agentOfReview(as: string): Promise<unknown> {
    const response = await send('GET', `/api/v1/reviews/${reviewId}`, as);
    expect(response.status).toBe(200);
    return ((await response.json()) as { agent: unknown }).agent;
  }

  it('shows the agent as not watching without an open watch, to every reader', async () => {
    // The agent reads first, so a read that counted as watching would show in the later answers.
    for (const as of ['agent', 'author', 'anna']) {
      expect(await agentOfReview(as)).toEqual({ watching: false, since: expect.any(String) });
    }
  });

  it('shows the agent as watching while its watch connection stays open', async () => {
    const page = await openStream();
    await nextEvent(page);
    await nextEvent(page);
    const watch = await openStream('agent');
    const status = (await nextEvent(page))?.data;
    await nextEvent(page);

    for (const as of ['author', 'anna', 'agent']) {
      expect(await agentOfReview(as)).toEqual({ watching: true, since: status?.since });
    }

    await watch.close();
    await nextEvent(page);
    expect(await agentOfReview('anna')).toMatchObject({ watching: false });
  });
});

describe('POST /api/v1/reviews/{id}/close', () => {
  it("closes the review for the author's agent", async () => {
    const response = await send('POST', `/api/v1/reviews/${reviewId}/close`, 'agent', {});

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: reviewId, state: 'closed' });
  });

  it("closes the review from the author's browser", async () => {
    const response = await send('POST', `/api/v1/reviews/${reviewId}/close`, 'author', {});

    expect(await response.json()).toEqual({ id: reviewId, state: 'closed' });
  });

  it('refuses another reviewer with 403', async () => {
    const response = await send('POST', `/api/v1/reviews/${reviewId}/close`, 'anna', {});

    expect(response.status).toBe(403);
  });

  it('answers 404 for an unknown review', async () => {
    expect((await send('POST', '/api/v1/reviews/r_unknown/close', 'agent', {})).status).toBe(404);
  });
});

describe('POST /api/v1/reviews/{id}/publish-requests', () => {
  it("asks the agent for an update from the author's browser", async () => {
    const response = await send(
      'POST',
      `/api/v1/reviews/${reviewId}/publish-requests`,
      'author',
      {},
    );

    expect(response.status).toBe(202);
    expect(store.eventsAfter(reviewId, 0).at(-1)).toMatchObject({
      type: 'publish.requested',
      payload: { by: { name: 'author', kind: 'human' } },
    });
  });

  it('gives the time of the latest request in the review', async () => {
    const before = await (await send('GET', `/api/v1/reviews/${reviewId}`, 'anna')).json();
    await send('POST', `/api/v1/reviews/${reviewId}/publish-requests`, 'author', {});

    const after = await (await send('GET', `/api/v1/reviews/${reviewId}`, 'anna')).json();

    expect(before).not.toHaveProperty('updateRequestedAt');
    expect(after).toHaveProperty(
      'updateRequestedAt',
      store.eventsAfter(reviewId, 0).at(-1)?.createdAt,
    );
  });

  it('refuses the agent and other reviewers with 403', async () => {
    for (const as of ['agent', 'anna']) {
      const response = await send('POST', `/api/v1/reviews/${reviewId}/publish-requests`, as, {});
      expect(response.status).toBe(403);
    }
  });

  it('refuses a closed review with 409', async () => {
    await send('POST', `/api/v1/reviews/${reviewId}/close`, 'author', {});

    const response = await send(
      'POST',
      `/api/v1/reviews/${reviewId}/publish-requests`,
      'author',
      {},
    );

    expect(response.status).toBe(409);
  });
});
