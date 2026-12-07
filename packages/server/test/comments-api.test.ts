import { markdownFormat, VERSION } from '@doc-review/core';
import type { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import type { SignInProvider } from '../src/provider';
import type { User } from '../src/user';
import { Store } from '../src/store';

// The comment endpoints, with a fake sign-in provider acting as several
// reviewers. A browser request names its user in the X-Test-User header, and
// the author's browser is the user named "author".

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

interface ProblemBody {
  title: string;
  detail: string;
  invalidParams?: { name: string; reason: string }[];
}

/** Send a request as a browser user, or with `as: 'agent'` as the agent. */
function send(
  method: string,
  path: string,
  options: { as?: string; body?: unknown } = {},
): Promise<Response> {
  const as = options.as ?? 'author';
  return Promise.resolve(
    app.request(path, {
      method,
      headers: {
        ...(as === 'agent'
          ? { Authorization: `Bearer ${TOKEN}`, 'Doc-Review-Client': VERSION }
          : { 'X-Test-User': as }),
        ...(method !== 'GET' && { 'Content-Type': 'application/json' }),
      },
      ...(options.body !== undefined && { body: JSON.stringify(options.body) }),
    }),
  );
}

async function publishPlan(content: string, extra: Record<string, unknown> = {}) {
  const response = await send('POST', '/api/v1/publish', {
    as: 'agent',
    body: { files: [{ repository: 'Irisity/plans', path: 'plan.md', content }], ...extra },
  });
  return { response, body: (await response.json()) as Record<string, unknown> };
}

function anchorOf(content: string, quote: string) {
  const { text } = markdownFormat.render(content).rendered;
  const at = text.indexOf(quote);
  return {
    quote,
    prefix: text.slice(Math.max(0, at - 40), at),
    suffix: text.slice(at + quote.length, at + quote.length + 40),
    offset: at,
  };
}

async function createComment(
  as = 'author',
  overrides: Record<string, unknown> = {},
): Promise<Response> {
  return send('POST', `/api/v1/reviews/${reviewId}/comments`, {
    as,
    body: {
      documentId,
      revision: 1,
      body: 'Why every 30 seconds?',
      sentToAgent: true,
      anchor: anchorOf(PLAN, 'every 30 seconds'),
      ...overrides,
    },
  });
}

async function newComment(as = 'author'): Promise<string> {
  const response = await createComment(as);
  expect(response.status).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

interface ThreadView {
  id: string;
  documentId: string;
  state: string;
  author: { id: string; name: string; kind: string };
  body: string;
  sentToAgent: boolean;
  latestSeq: number;
  awaitingAgent?: number;
  resolvedBy?: { name: string; kind: string };
  anchors: Record<string, unknown>[];
  replies: {
    id: string;
    author: { kind: string };
    answersSeq?: number;
    plannedChange?: boolean;
    body: string;
  }[];
}

async function threads(): Promise<ThreadView[]> {
  const response = await send('GET', `/api/v1/reviews/${reviewId}/comments`);
  expect(response.status).toBe(200);
  return ((await response.json()) as { threads: ThreadView[] }).threads;
}

beforeEach(async () => {
  store = new Store(':memory:');
  app = createApp({
    provider: fakeProvider,
    store,
    agentToken: TOKEN,
    baseUrl: 'http://127.0.0.1:6380',
    log: () => {},
  });
  const { body } = await publishPlan(PLAN);
  reviewId = (body.review as { id: string }).id;
  documentId = (body.files as { documentId: string }[])[0].documentId;
});

afterEach(() => {
  store.close();
});

describe('GET /api/v1/me', () => {
  it('names the user behind a browser request', async () => {
    const response = await send('GET', '/api/v1/me', { as: 'anna' });
    expect(await response.json()).toEqual({ id: 'fake:anna', name: 'anna' });
  });

  it('rejects a request that names no user', async () => {
    expect((await app.request('/api/v1/me')).status).toBe(401);
  });
});

describe('GET /api/v1/reviews', () => {
  it("lists the caller's reviews that hold a document, newest first", async () => {
    const { body } = await publishPlan(PLAN, { new: true });
    const newer = (body.review as { id: string }).id;

    const response = await send('GET', '/api/v1/reviews?repository=Irisity%2Fplans&path=plan.md', {
      as: 'agent',
    });

    const answer = (await response.json()) as { reviews: { id: string; url: string }[] };
    expect(answer.reviews.map((review) => review.id)).toEqual([newer, reviewId]);
    expect(answer.reviews[0].url).toBe(`http://127.0.0.1:6380/r/${newer}`);
  });

  it("lists none of another user's reviews", async () => {
    const response = await send('GET', '/api/v1/reviews?repository=Irisity%2Fplans&path=plan.md', {
      as: 'anna',
    });
    expect(await response.json()).toEqual({ reviews: [] });
  });

  it('names each missing filter', async () => {
    const response = await send('GET', '/api/v1/reviews?repository=%20', { as: 'agent' });
    expect(response.status).toBe(400);
    const problem = (await response.json()) as ProblemBody;
    expect(problem.invalidParams!.map((p) => p.name)).toEqual(['repository', 'path']);
  });
});

describe('threads', () => {
  it('creates a thread and lists it with its anchor and source lines', async () => {
    const id = await newComment('anna');

    const [thread] = await threads();

    expect(thread).toMatchObject({
      id,
      documentId,
      state: 'open',
      author: { id: 'fake:anna', name: 'anna', kind: 'human' },
      body: 'Why every 30 seconds?',
      sentToAgent: true,
      replies: [],
    });
    expect(thread.latestSeq).toBeGreaterThan(0);
    expect(thread.anchors).toEqual([
      {
        revision: 1,
        status: 'placed',
        quote: 'every 30 seconds',
        prefix: expect.stringContaining('The probe runs '),
        suffix: expect.stringContaining('.'),
        start: expect.any(Number),
        end: expect.any(Number),
        lines: { start: 3, end: 3 },
      },
    ]);
  });

  it('keeps the diagram index of a comment on a diagram label across a revision', async () => {
    const diagram = '```mermaid\ngraph TD\n  A[Start] --> B[Finish]\n```\n';
    const rest = PLAN.slice('# Plan\n\n'.length);
    const withDiagram = `# Plan\n\n${diagram}\n${rest}`;
    expect((await publishPlan(withDiagram)).response.status).toBe(200);
    const created = await createComment('anna', {
      revision: 2,
      anchor: { quote: 'Start', prefix: '', suffix: '', offset: 0, diagramIndex: 0 },
    });
    expect(created.status, await created.clone().text()).toBe(201);

    const [placed] = await threads();
    expect(placed.anchors).toMatchObject([{ revision: 2, status: 'placed', diagramIndex: 0 }]);

    const moved = `# Plan\n\nA new paragraph comes first.\n\n${diagram}\n${rest}`;
    expect((await publishPlan(moved)).response.status).toBe(200);

    const [carried] = await threads();
    expect(carried.anchors.at(-1)).toMatchObject({
      revision: 3,
      status: 'placed',
      diagramIndex: 0,
    });
  });

  it('names each invalid parameter of a new thread', async () => {
    const response = await createComment('anna', {
      revision: 0,
      sentToAgent: 'yes',
      anchor: { quote: '', prefix: 'x'.repeat(201), suffix: '', offset: -1 },
    });
    expect(response.status).toBe(400);
    const problem = (await response.json()) as ProblemBody;
    expect(problem.invalidParams!.map((p) => p.name)).toEqual([
      'revision',
      'sentToAgent',
      'anchor.quote',
      'anchor.prefix',
      'anchor.offset',
    ]);
  });

  it('answers 400 naming the quote when the revision lacks the selected text', async () => {
    const response = await createComment('anna', {
      anchor: { quote: 'not there', prefix: '', suffix: '', offset: 0 },
    });
    expect(response.status).toBe(400);
    expect(((await response.json()) as ProblemBody).invalidParams![0].name).toBe('anchor.quote');
  });

  it('answers 413 for a comment over 10 KB', async () => {
    const response = await createComment('anna', { body: 'x'.repeat(10 * 1024 + 1) });
    expect(response.status).toBe(413);
  });

  it('answers 404 for a review that does not exist', async () => {
    const response = await send('POST', '/api/v1/reviews/r_none/comments', {
      as: 'anna',
      body: {
        documentId,
        revision: 1,
        body: 'x',
        sentToAgent: false,
        anchor: anchorOf(PLAN, 'Plan'),
      },
    });
    expect(response.status).toBe(404);
  });

  it('answers 403 when the agent starts a thread', async () => {
    expect((await createComment('agent')).status).toBe(403);
  });

  it('answers 409 for a comment on a closed review', async () => {
    store.setReviewState(reviewId, 'closed');
    expect((await createComment('anna')).status).toBe(409);
  });
});

describe('replies', () => {
  it("posts the agent's reply with the event it answers", async () => {
    const id = await newComment('anna');
    const [{ latestSeq }] = await threads();

    const response = await send('POST', `/api/v1/comments/${id}/replies`, {
      as: 'agent',
      body: { body: 'I will make it hourly.', seq: latestSeq },
    });

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ thread: id });
    const [thread] = await threads();
    expect(thread.replies).toMatchObject([
      { author: { kind: 'agent' }, answersSeq: latestSeq, body: 'I will make it hourly.' },
    ]);
  });

  it("marks the agent's reply that plans a change", async () => {
    const id = await newComment('anna');
    const [{ latestSeq }] = await threads();

    const response = await send('POST', `/api/v1/comments/${id}/replies`, {
      as: 'agent',
      body: { body: 'valid-change: I will make it hourly.', seq: latestSeq, plannedChange: true },
    });

    expect(response.status).toBe(201);
    const [thread] = await threads();
    expect(thread.replies[0].plannedChange).toBe(true);
  });

  it("leaves plannedChange off the agent's other replies", async () => {
    const id = await newComment('anna');
    const [{ latestSeq }] = await threads();
    await send('POST', `/api/v1/comments/${id}/replies`, {
      as: 'agent',
      body: { body: 'valid-explanation: It matches the old service.', seq: latestSeq },
    });

    const [thread] = await threads();
    expect(thread.replies[0]).not.toHaveProperty('plannedChange');
  });

  it('answers 400 naming plannedChange when a person sends it', async () => {
    const id = await newComment('anna');
    const response = await send('POST', `/api/v1/comments/${id}/replies`, {
      as: 'bo',
      body: { body: 'Me too.', sentToAgent: false, plannedChange: true },
    });
    expect(response.status).toBe(400);
    expect(((await response.json()) as ProblemBody).invalidParams![0].name).toBe('plannedChange');
  });

  it('gives the event a thread waits on the agent for, until the agent replies', async () => {
    const id = await newComment('anna');
    const [waiting] = await threads();
    expect(waiting.awaitingAgent).toBe(waiting.latestSeq);

    await send('POST', `/api/v1/comments/${id}/replies`, {
      as: 'agent',
      body: { body: 'valid-explanation: It matches the old service.', seq: waiting.latestSeq },
    });

    const [answered] = await threads();
    expect(answered).not.toHaveProperty('awaitingAgent');
  });

  it('gives no awaited event for a thread not sent to the agent', async () => {
    const response = await createComment('anna', { sentToAgent: false });
    expect(response.status).toBe(201);

    const [thread] = await threads();
    expect(thread).not.toHaveProperty('awaitingAgent');
  });

  it('answers 400 naming seq when the agent leaves it out', async () => {
    const id = await newComment('anna');
    const response = await send('POST', `/api/v1/comments/${id}/replies`, {
      as: 'agent',
      body: { body: 'x' },
    });
    expect(response.status).toBe(400);
    expect(((await response.json()) as ProblemBody).invalidParams![0].name).toBe('seq');
  });

  it('answers 410 to a reply to a comment that its writer deleted', async () => {
    const id = await newComment('anna');
    const [{ latestSeq }] = await threads();
    await send('DELETE', `/api/v1/comments/${id}`, { as: 'anna' });

    const response = await send('POST', `/api/v1/comments/${id}/replies`, {
      as: 'agent',
      body: { body: 'x', seq: latestSeq },
    });

    expect(response.status).toBe(410);
    expect(((await response.json()) as ProblemBody).detail).toContain('deleted');
  });
});

describe('editing and deleting', () => {
  it("answers 403 to an edit of another reviewer's comment", async () => {
    const id = await newComment('anna');
    const response = await send('PATCH', `/api/v1/comments/${id}`, {
      as: 'bo',
      body: { body: 'x' },
    });
    expect(response.status).toBe(403);
  });

  it('lets the writer edit until another reviewer replies, then answers 409', async () => {
    const id = await newComment('anna');
    const edit = () =>
      send('PATCH', `/api/v1/comments/${id}`, { as: 'anna', body: { body: 'New text.' } });

    expect((await edit()).status).toBe(200);
    await send('POST', `/api/v1/comments/${id}/replies`, {
      as: 'bo',
      body: { body: 'Seen.', sentToAgent: false },
    });
    expect((await edit()).status).toBe(409);
    expect((await send('DELETE', `/api/v1/comments/${id}`, { as: 'anna' })).status).toBe(409);
  });

  it('refuses a field other than body in an edit', async () => {
    const id = await newComment('anna');
    const response = await send('PATCH', `/api/v1/comments/${id}`, {
      as: 'anna',
      body: { body: 'x', sentToAgent: false },
    });
    expect(response.status).toBe(400);
    expect(((await response.json()) as ProblemBody).invalidParams![0].name).toBe('sentToAgent');
  });

  it('deletes a thread and answers 204', async () => {
    const id = await newComment('anna');
    const response = await send('DELETE', `/api/v1/comments/${id}`, { as: 'anna' });
    expect(response.status).toBe(204);
    expect(await threads()).toEqual([]);
  });

  it('answers 415 to a delete without a JSON content type', async () => {
    const id = await newComment('anna');
    const response = await app.request(`/api/v1/comments/${id}`, {
      method: 'DELETE',
      headers: { 'X-Test-User': 'anna' },
    });
    expect(response.status).toBe(415);
  });
});

describe('resolving and reopening', () => {
  it("lets any reviewer resolve and reopen another reviewer's thread", async () => {
    const id = await newComment('anna');

    const resolved = await send('POST', `/api/v1/comments/${id}/resolve`, { as: 'bo' });
    expect(await resolved.json()).toEqual({ thread: id, state: 'resolved' });
    expect((await threads())[0].resolvedBy).toEqual({ id: 'fake:bo', name: 'bo', kind: 'human' });

    const reopened = await send('POST', `/api/v1/comments/${id}/reopen`, { as: 'author' });
    expect(await reopened.json()).toEqual({ thread: id, state: 'open' });
  });

  it('shows the agent as the one who resolved a thread with the token', async () => {
    const id = await newComment('anna');
    await send('POST', `/api/v1/comments/${id}/resolve`, { as: 'agent' });
    expect((await threads())[0].resolvedBy).toEqual({
      id: author.id,
      name: 'author',
      kind: 'agent',
    });
  });

  it('answers 403 when the agent reopens a thread', async () => {
    const id = await newComment('anna');
    await send('POST', `/api/v1/comments/${id}/resolve`, { as: 'bo' });
    expect((await send('POST', `/api/v1/comments/${id}/reopen`, { as: 'agent' })).status).toBe(403);
  });

  it('answers 404 when the agent reopens a comment that does not exist', async () => {
    const response = await send('POST', '/api/v1/comments/c_doesnotexist/reopen', { as: 'agent' });
    expect(response.status).toBe(404);
  });

  it('answers 410 when the agent reopens a comment that its writer deleted', async () => {
    const id = await newComment('anna');
    await send('DELETE', `/api/v1/comments/${id}`, { as: 'anna' });

    const response = await send('POST', `/api/v1/comments/${id}/reopen`, { as: 'agent' });

    expect(response.status).toBe(410);
  });
});

describe('publishing with hints', () => {
  it('re-anchors each thread on the new revision with the hint the agent gives', async () => {
    const id = await newComment('anna');
    const edited = PLAN.replace('every 30 seconds', 'every **hour**');

    const { response } = await publishPlan(edited, {
      anchors: { [id]: { quote: 'every **hour**' } },
    });

    expect(response.status).toBe(200);
    const [thread] = await threads();
    expect(thread.anchors[1]).toMatchObject({ revision: 2, status: 'moved', quote: 'every hour' });
  });

  it('answers 400 naming a hint for a thread the review lacks, and publishes nothing', async () => {
    const { response, body } = await publishPlan(`${PLAN}\nMore.\n`, {
      anchors: { c_none: 'removed' },
    });
    expect(response.status).toBe(400);
    expect((body as unknown as ProblemBody).invalidParams![0].name).toBe('anchors.c_none');
    expect(store.latestRevisionNumber(documentId)).toBe(1);
  });

  it('answers 400 naming a malformed hint', async () => {
    const { response, body } = await publishPlan(PLAN, {
      anchors: { c_1: { text: 'x' }, c_2: 'gone' },
    });
    expect(response.status).toBe(400);
    expect((body as unknown as ProblemBody).invalidParams!.map((p) => p.name)).toEqual([
      'anchors.c_1',
      'anchors.c_2',
    ]);
  });
});
