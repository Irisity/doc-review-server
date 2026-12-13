import { createHash, createHmac } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAX_IMAGE_BYTES, UPDATE_INSTRUCTION, VERSION } from '@doc-review/core';
import type { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp, MAX_BODY_BYTES, type AppOptions } from '../src/app';
import type { SignInProvider } from '../src/provider';
import type { User } from '../src/user';
import { MAX_REVISION_BYTES } from '../src/publish';
import { Store } from '../src/store';

const TOKEN = 'test-agent-token';
const author: User = { id: 'fake:author', name: 'Author' };

/**
 * A sign-in provider that the command line can't select. A browser request
 * names its user in the X-Test-User header, and one without it is rejected.
 */
const fakeProvider: SignInProvider = {
  name: 'fake',
  author,
  identify: (request) => {
    const id = request.headers.get('x-test-user');
    return id ? { id: `fake:${id}`, name: id } : null;
  },
};

let store: Store;
let app: Hono;

function makeApp(overrides: Partial<AppOptions> = {}): Hono {
  return createApp({
    provider: fakeProvider,
    store,
    agentToken: TOKEN,
    baseUrl: 'http://127.0.0.1:6380',
    log: () => {},
    ...overrides,
  });
}

beforeEach(() => {
  store = new Store(':memory:');
  app = makeApp();
});

afterEach(() => {
  store.close();
});

function publishRequest(body: unknown, headers: Record<string, string> = {}) {
  return app.request('/api/v1/publish', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
      'Doc-Review-Client': VERSION,
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function doc(path: string, content: string) {
  return { repository: 'Irisity/irisplus-ent', path, content };
}

interface PublishAnswer {
  review: { id: string; title: string; url: string; created: boolean; reopened: boolean };
  files: { documentId: string; revision: number; skipped: boolean }[];
}

interface ProblemBody {
  title: string;
  detail: string;
  invalidParams: { name: string; reason: string }[];
}

async function problemOf(response: Response): Promise<ProblemBody> {
  return (await response.json()) as ProblemBody;
}

async function publishOk(body: unknown): Promise<PublishAnswer> {
  const response = await publishRequest(body);
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as PublishAnswer;
}

describe('GET /api/version', () => {
  it('returns the server version and the oldest tool version it supports', async () => {
    const response = await app.request('/api/version');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ version: VERSION, clientVersions: { min: '0.1.0' } });
  });

  it('proves that it holds the agent token to a request that carries a nonce', async () => {
    const response = await app.request('/api/version', {
      headers: { 'Doc-Review-Nonce': 'abc123' },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      version: VERSION,
      clientVersions: { min: '0.1.0' },
      tokenProof: createHmac('sha256', TOKEN).update('abc123').digest('hex'),
    });
  });

  it('leaves out the proof without a nonce', async () => {
    const response = await app.request('/api/version');

    expect(await response.json()).not.toHaveProperty('tokenProof');
  });

  it('leaves out the proof for a nonce that is empty or over 256 characters', async () => {
    for (const nonce of ['', 'a'.repeat(257)]) {
      const response = await app.request('/api/version', {
        headers: { 'Doc-Review-Nonce': nonce },
      });

      expect(response.status, nonce.length.toString()).toBe(200);
      expect(await response.json()).not.toHaveProperty('tokenProof');
    }
  });

  it('proves a nonce of exactly 256 characters', async () => {
    const response = await app.request('/api/version', {
      headers: { 'Doc-Review-Nonce': 'a'.repeat(256) },
    });

    expect(await response.json()).toHaveProperty('tokenProof');
  });

  it('answers a tool that the server no longer supports', async () => {
    app = makeApp({ minClientVersion: '9.0.0' });

    const response = await app.request('/api/version', {
      headers: { 'Doc-Review-Client': '0.0.1' },
    });

    expect(response.status).toBe(200);
  });
});

describe('client version', () => {
  it('turns away an unsupported tool with 426 and the command that updates it', async () => {
    app = makeApp({ minClientVersion: '0.2.0' });

    const response = await publishRequest(
      { files: [doc('a.md', 'a')] },
      { 'Doc-Review-Client': '0.1.9' },
    );

    expect(response.status).toBe(426);
    expect(response.headers.get('content-type')).toBe('application/problem+json');
    expect((await problemOf(response)).detail).toContain(UPDATE_INSTRUCTION);
  });

  it('accepts a request without the header, as a browser sends it', async () => {
    app = makeApp({ minClientVersion: '9.0.0' });

    const response = await app.request('/api/v1/reviews/r_missing', {
      headers: { 'X-Test-User': 'reader' },
    });

    expect(response.status).toBe(404);
  });

  it('rejects a header that is not a version', async () => {
    const response = await publishRequest(
      { files: [doc('a.md', 'a')] },
      { 'Doc-Review-Client': 'latest' },
    );

    expect(response.status).toBe(400);
    expect((await problemOf(response)).invalidParams[0].name).toBe('Doc-Review-Client');
  });
});

describe('request checks', () => {
  it('answers an unknown API path with a Problem Details 404', async () => {
    const response = await app.request('/api/v1/nothing');

    expect(response.status).toBe(404);
    expect(response.headers.get('Content-Type')).toMatch(/^application\/problem\+json/);
    expect((await problemOf(response)).title).toBe('Not found');
  });

  it('answers an internal failure with a Problem Details 500 and logs it', async () => {
    const lines: string[] = [];
    const failing = makeApp({
      store: Object.assign(Object.create(store) as Store, {
        getReview: () => {
          throw new Error('disk gone');
        },
      }),
      log: (line) => lines.push(line),
    });

    const response = await failing.request('/api/v1/reviews/r_x', {
      headers: { 'X-Test-User': 'reader' },
    });

    expect(response.status).toBe(500);
    expect(response.headers.get('Content-Type')).toMatch(/^application\/problem\+json/);
    expect((await problemOf(response.clone())).title).toBe('Internal error');
    expect(await response.text()).not.toContain('disk gone');
    expect(lines.some((line) => line.includes('disk gone'))).toBe(true);
  });

  it('rejects a Host header that names another host', async () => {
    const response = await app.request('/api/version', { headers: { Host: 'evil.example:6380' } });
    const page = await app.request('/r/r_any', { headers: { Host: 'evil.example:6380' } });

    expect(response.status).toBe(400);
    expect(page.status).toBe(400);
  });

  it('accepts the loopback names with a port', async () => {
    for (const host of ['localhost:6380', '127.0.0.1:6380', '[::1]:6380']) {
      const response = await app.request('/api/version', { headers: { Host: host } });
      expect(response.status, host).toBe(200);
    }
  });

  it('rejects an API request that the browser labels cross-site', async () => {
    const response = await app.request('/api/version', {
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });

    expect(response.status).toBe(403);
  });

  it('accepts an API request from the same origin', async () => {
    const response = await app.request('/api/version', {
      headers: { 'Sec-Fetch-Site': 'same-origin' },
    });

    expect(response.status).toBe(200);
  });

  it('rejects a write that is not JSON', async () => {
    const response = await publishRequest('files=a', { 'Content-Type': 'text/plain' });

    expect(response.status).toBe(415);
  });

  it('applies the JSON check to every method that changes state', async () => {
    for (const method of ['PUT', 'PATCH', 'DELETE']) {
      const response = await app.request('/api/v1/reviews/r_x', { method });
      expect(response.status, method).toBe(415);
    }
  });

  it('rejects a body over the request limit', async () => {
    const response = await publishRequest({
      files: [doc('a.md', 'a'.repeat(MAX_BODY_BYTES))],
    });

    expect(response.status).toBe(413);
    expect((await problemOf(response)).title).toBe('Request too large');
  });
});

describe('POST /api/v1/publish', () => {
  it('requires the agent token', async () => {
    const response = await publishRequest({ files: [doc('a.md', 'a')] }, { Authorization: '' });

    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe('Bearer');
  });

  it('rejects a wrong agent token', async () => {
    const response = await publishRequest(
      { files: [doc('a.md', 'a')] },
      { Authorization: 'Bearer wrong-token' },
    );

    expect(response.status).toBe(401);
  });

  it("doesn't let a signed-in browser publish", async () => {
    const response = await publishRequest(
      { files: [doc('a.md', 'a')] },
      { Authorization: '', 'X-Test-User': 'reader' },
    );

    expect(response.status).toBe(401);
  });

  it('creates a review and returns its link', async () => {
    const answer = await publishOk({ files: [doc('docs/plan.md', '# Plan\n')] });

    expect(answer.review.created).toBe(true);
    expect(answer.review.url).toBe(`http://127.0.0.1:6380/r/${answer.review.id}`);
    expect(answer.files[0]).toMatchObject({ revision: 1, skipped: false });
  });

  it('continues the review that holds the file, and skips it when unchanged', async () => {
    const first = await publishOk({ files: [doc('docs/plan.md', '# Plan\n')] });

    const second = await publishOk({ files: [doc('docs/plan.md', '# Plan\n')] });

    expect(second.review).toMatchObject({ id: first.review.id, created: false });
    expect(second.files[0]).toMatchObject({ revision: 1, skipped: true });
  });

  it('names an unknown review in a 400', async () => {
    const response = await publishRequest({ review: 'r_unknown', files: [doc('a.md', 'a')] });

    expect(response.status).toBe(400);
    expect((await problemOf(response)).invalidParams).toEqual([
      { name: 'review', reason: 'Names no review of yours.' },
    ]);
  });

  it('names the file whose revision is over 2 MB', async () => {
    const response = await publishRequest({
      files: [doc('a.md', 'a'), doc('b.md', 'b'.repeat(MAX_REVISION_BYTES + 1))],
    });

    expect(response.status).toBe(413);
    expect((await problemOf(response)).invalidParams[0].name).toBe('files[1].content');
  });

  it('names each invalid parameter', async () => {
    const response = await publishRequest({
      review: 'r_x',
      new: true,
      files: [doc('../outside.md', 'a'), doc('a.md', 'a'), doc('a.md', 'b'), { path: 'b.md' }],
    });

    expect(response.status).toBe(400);
    expect((await problemOf(response)).invalidParams.map((p) => p.name)).toEqual([
      'new',
      'files[0].path',
      'files[2].path',
      'files[3].repository',
      'files[3].content',
    ]);
  });

  it.each([
    { case: 'a body that is not an object', body: [], param: 'body' },
    { case: 'an empty files list', body: { files: [] }, param: 'files' },
    { case: 'files that are not a list', body: { files: 'a.md' }, param: 'files' },
    { case: 'a file that is not an object', body: { files: [42] }, param: 'files[0]' },
    {
      case: 'an empty review',
      body: { review: '', files: [doc('a.md', 'a')] },
      param: 'review',
    },
    {
      case: 'a new that is not a boolean',
      body: { new: 'yes', files: [doc('a.md', 'a')] },
      param: 'new',
    },
    {
      case: 'an absolute path',
      body: { files: [doc('/abs.md', 'a')] },
      param: 'files[0].path',
    },
    {
      case: 'a path with a backslash',
      body: { files: [doc('a\\b.md', 'a')] },
      param: 'files[0].path',
    },
  ])('rejects $case and names $param', async ({ body, param }) => {
    const response = await publishRequest(body);

    expect(response.status).toBe(400);
    expect((await problemOf(response)).invalidParams.map((p) => p.name)).toEqual([param]);
  });

  it('rejects a blank note', async () => {
    const response = await publishRequest({ note: '   ', files: [doc('a.md', 'a')] });

    expect(response.status).toBe(400);
    expect((await problemOf(response)).invalidParams).toEqual([
      { name: 'note', reason: 'Must be text that is not blank.' },
    ]);
  });

  it('names a new review after its title', async () => {
    const answer = await publishOk({
      title: 'Probe interval plan',
      files: [doc('docs/plan.md', 'one\n')],
    });

    expect(answer.review.title).toBe('Probe interval plan');
  });

  it('renames an existing review that a publish gives a title', async () => {
    const first = await publishOk({ files: [doc('docs/plan.md', 'one\n')] });
    const second = await publishOk({
      title: 'Renamed plan',
      files: [doc('docs/plan.md', 'one\n')],
    });

    expect(second.review).toMatchObject({ id: first.review.id, title: 'Renamed plan' });
    const review = await app.request(`/api/v1/reviews/${first.review.id}`, {
      headers: { 'X-Test-User': 'reader' },
    });
    expect(((await review.json()) as { title: string }).title).toBe('Renamed plan');
  });

  it('rejects a blank title and one over 200 characters', async () => {
    for (const title of ['  ', 'x'.repeat(201)]) {
      const response = await publishRequest({ title, files: [doc('docs/plan.md', 'one\n')] });
      expect(response.status).toBe(400);
      expect((await problemOf(response)).invalidParams).toEqual([
        expect.objectContaining({ name: 'title' }),
      ]);
    }
  });

  it('rejects a body that is not valid JSON', async () => {
    const response = await publishRequest('{"files": [');

    expect(response.status).toBe(400);
  });
});

describe('reading a review', () => {
  it('lists the documents and their revisions to a signed-in reader', async () => {
    const first = await publishOk({ files: [doc('docs/plan.md', 'one\n')] });
    await publishOk({ files: [doc('docs/plan.md', 'two\n')], note: 'Second draft' });

    const response = await app.request(`/api/v1/reviews/${first.review.id}`, {
      headers: { 'X-Test-User': 'reader' },
    });

    expect(response.status).toBe(200);
    const review = (await response.json()) as {
      id: string;
      title: string;
      state: string;
      documents: { revisions: { number: number; note?: string }[] }[];
    };
    expect(review).toMatchObject({ id: first.review.id, title: 'plan.md', state: 'open' });
    expect(review).toHaveProperty('owner', { id: author.id, name: author.name });
    expect(review.documents).toHaveLength(1);
    expect(review.documents[0].revisions.map((r) => r.number)).toEqual([1, 2]);
    expect(review.documents[0].revisions[0]).not.toHaveProperty('note');
    expect(review.documents[0].revisions[1].note).toBe('Second draft');
  });

  it('returns an older revision with its stored text', async () => {
    const answer = await publishOk({ files: [doc('docs/plan.md', 'one\r\n')] });
    await publishOk({ files: [doc('docs/plan.md', 'two\n')] });

    const response = await app.request(
      `/api/v1/reviews/${answer.review.id}/documents/${answer.files[0].documentId}/revisions/1`,
      { headers: { 'X-Test-User': 'reader' } },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ number: 1, content: 'one\n' });
  });

  it('answers 404 for a revision that does not exist', async () => {
    const answer = await publishOk({ files: [doc('docs/plan.md', 'one\n')] });
    const base = `/api/v1/reviews/${answer.review.id}/documents/${answer.files[0].documentId}`;

    for (const path of [`${base}/revisions/2`, `${base}/revisions/0`, `${base}/revisions/x`]) {
      const response = await app.request(path, { headers: { 'X-Test-User': 'reader' } });
      expect(response.status, path).toBe(404);
    }
  });

  it("doesn't find a document through another review's id", async () => {
    const one = await publishOk({ files: [doc('docs/a.md', 'a\n')] });
    const two = await publishOk({ files: [doc('docs/b.md', 'b\n')], new: true });

    const response = await app.request(
      `/api/v1/reviews/${two.review.id}/documents/${one.files[0].documentId}/revisions/1`,
      { headers: { 'X-Test-User': 'reader' } },
    );

    expect(response.status).toBe(404);
  });

  it('answers 404 for an unknown review', async () => {
    const response = await app.request('/api/v1/reviews/r_unknown', {
      headers: { 'X-Test-User': 'reader' },
    });

    expect(response.status).toBe(404);
  });

  it('lets a request with the agent token read a review as the author', async () => {
    const answer = await publishOk({ files: [doc('docs/plan.md', 'one\n')] });

    const response = await app.request(`/api/v1/reviews/${answer.review.id}`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
    });

    expect(response.status).toBe(200);
    expect(((await response.json()) as { id: string }).id).toBe(answer.review.id);
  });

  it('rejects a request that the provider does not identify', async () => {
    const answer = await publishOk({ files: [doc('docs/plan.md', 'one\n')] });

    const response = await app.request(`/api/v1/reviews/${answer.review.id}`);

    expect(response.status).toBe(401);
  });

  it('rejects a revision request that the provider does not identify', async () => {
    const response = await app.request('/api/v1/reviews/r_x/documents/d_x/revisions/1');

    expect(response.status).toBe(401);
  });
});

describe('images', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const PNG_SHA = createHash('sha256').update(PNG).digest('hex');

  function upload(body: unknown, headers: Record<string, string> = {}) {
    return app.request('/api/v1/images', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(body),
    });
  }

  const png = { type: 'image/png', content: PNG.toString('base64') };

  async function publishWithImage(path = 'docs/plan.md', review?: string) {
    return publishOk({
      ...(review ? { review } : { new: true }),
      files: [{ ...doc(path, '![a](a.png)\n'), images: { 'a.png': PNG_SHA } }],
    });
  }

  function fetchImage(reviewId: string, sha256: string) {
    return app.request(`/api/v1/reviews/${reviewId}/images/${sha256}`, {
      headers: { 'X-Test-User': 'reader' },
    });
  }

  it('stores a new image with 201 and its sha256, and one it holds with 200', async () => {
    const first = await upload(png);
    const second = await upload(png);

    expect(first.status).toBe(201);
    expect(await first.json()).toEqual({ sha256: PNG_SHA });
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ sha256: PNG_SHA });
  });

  it('answers 401 to an upload without the agent token', async () => {
    const response = await upload(png, { Authorization: '' });

    expect(response.status).toBe(401);
  });

  it('answers 400 naming type for a type that does not match the content', async () => {
    const response = await upload({ ...png, type: 'image/gif' });

    expect(response.status).toBe(400);
    expect(((await response.json()) as ProblemBody).invalidParams).toEqual([
      { name: 'type', reason: 'Does not match the content.' },
    ]);
  });

  it('answers 400 naming content for content that is no image or not base64', async () => {
    for (const content of [Buffer.from('ssh-ed25519 AAAA').toString('base64'), 'not base64!']) {
      const response = await upload({ ...png, content });

      expect(response.status, content).toBe(400);
      expect(((await response.json()) as ProblemBody).invalidParams.map((p) => p.name)).toEqual([
        'content',
      ]);
    }
  });

  it('answers 400 naming type for a type that is no image type', async () => {
    const response = await upload({ ...png, type: 'text/html' });

    expect(response.status).toBe(400);
    expect(((await response.json()) as ProblemBody).invalidParams).toEqual([
      {
        name: 'type',
        reason: 'Must be image/png, image/jpeg, image/gif, image/webp or image/svg+xml.',
      },
    ]);
  });

  it('answers 413 for an image over 10 MB', async () => {
    const large = Buffer.alloc(MAX_IMAGE_BYTES + 1);
    PNG.copy(large);

    const response = await upload({ ...png, content: large.toString('base64') });

    expect(response.status).toBe(413);
  });

  it('accepts an image of exactly 10 MB', async () => {
    const large = Buffer.alloc(MAX_IMAGE_BYTES);
    PNG.copy(large);

    const response = await upload({ ...png, content: large.toString('base64') });

    expect(response.status).toBe(201);
  });

  it('returns the revision with the image that each of its paths names', async () => {
    await upload(png);
    const answer = await publishWithImage();

    const response = await app.request(
      `/api/v1/reviews/${answer.review.id}/documents/${answer.files[0].documentId}/revisions/1`,
      { headers: { 'X-Test-User': 'reader' } },
    );

    expect(await response.json()).toMatchObject({ images: { 'a.png': PNG_SHA } });
  });

  it('refuses a publish whose image names no uploaded image, naming the path', async () => {
    const response = await publishRequest({
      files: [{ ...doc('docs/plan.md', '![a](a.png)\n'), images: { 'a.png': PNG_SHA } }],
    });

    expect(response.status).toBe(400);
    expect(((await response.json()) as ProblemBody).invalidParams).toEqual([
      { name: 'files[0].images.a.png', reason: 'Names no uploaded image.' },
    ]);
  });

  it('refuses a publish whose images map holds something other than a sha256', async () => {
    const response = await publishRequest({
      files: [{ ...doc('docs/plan.md', 'x\n'), images: { 'a.png': 'A'.repeat(64) } }],
    });

    expect(response.status).toBe(400);
    expect(((await response.json()) as ProblemBody).invalidParams).toEqual([
      {
        name: 'files[0].images.a.png',
        reason: 'Must be the lowercase hex sha256 of an uploaded image.',
      },
    ]);
  });

  it('serves an image of the review with its type and headers that keep it inert', async () => {
    await upload(png);
    const answer = await publishWithImage();

    const response = await fetchImage(answer.review.id, PNG_SHA);

    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(PNG);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-security-policy')).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    );
    expect(response.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
  });

  it("answers the same 404 for another review's image as for one that does not exist", async () => {
    await upload(png);
    await publishWithImage('docs/plan.md');
    const other = await publishOk({ new: true, files: [doc('docs/other.md', 'x\n')] });

    const outside = await fetchImage(other.review.id, PNG_SHA);
    const missing = await fetchImage(other.review.id, 'f'.repeat(64));

    expect(outside.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(await outside.json()).toEqual(await missing.json());
  });

  it('answers 401 to an image request that the provider does not identify', async () => {
    const response = await app.request(`/api/v1/reviews/r_x/images/${PNG_SHA}`);

    expect(response.status).toBe(401);
  });
});

describe('marking a revision as reviewed', () => {
  async function twoRevisions() {
    const first = await publishOk({ files: [doc('docs/plan.md', 'one\n')] });
    await publishOk({ files: [doc('docs/plan.md', 'two\n')] });
    const reviewId = first.review.id;
    const documentId = first.files[0].documentId;
    return { reviewId, documentId, url: `/api/v1/reviews/${reviewId}/documents/${documentId}` };
  }

  function mark(url: string, body: unknown, headers: Record<string, string> = {}) {
    return app.request(`${url}/checkpoint`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Test-User': 'reader', ...headers },
      body: JSON.stringify(body),
    });
  }

  async function documentsAs(reviewId: string, user: string) {
    const response = await app.request(`/api/v1/reviews/${reviewId}`, {
      headers: { 'X-Test-User': user },
    });
    return ((await response.json()) as { documents: Record<string, unknown>[] }).documents;
  }

  it("answers with the reader's checkpoint, which the review then gives that reader only", async () => {
    const { reviewId, url } = await twoRevisions();

    const response = await mark(url, { revision: 1 });

    expect(response.status).toBe(200);
    const answer = (await response.json()) as { revision: number; reviewedAt: string };
    expect(answer).toMatchObject({ revision: 1 });
    expect((await documentsAs(reviewId, 'reader'))[0].checkpoint).toEqual({
      revision: 1,
      reviewedAt: answer.reviewedAt,
    });
    expect((await documentsAs(reviewId, 'other'))[0]).not.toHaveProperty('checkpoint');
  });

  it('keeps a newer checkpoint when the reader marks an older revision', async () => {
    const { url } = await twoRevisions();
    await mark(url, { revision: 2 });

    const response = await mark(url, { revision: 1 });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ revision: 2 });
  });

  it('names the revision when the document does not have it', async () => {
    const { url } = await twoRevisions();

    for (const revision of [3, 0, 'x']) {
      const response = await mark(url, { revision });
      expect(response.status, String(revision)).toBe(400);
      expect(((await response.json()) as ProblemBody).invalidParams[0].name).toBe('revision');
    }
  });

  it('answers 403 to the agent token', async () => {
    const { url } = await twoRevisions();

    const response = await mark(url, { revision: 1 }, { Authorization: `Bearer ${TOKEN}` });

    expect(response.status).toBe(403);
  });

  it('answers 409 on a closed review', async () => {
    const { reviewId, url } = await twoRevisions();
    await app.request(`/api/v1/reviews/${reviewId}/close`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
      body: '{}',
    });

    expect((await mark(url, { revision: 1 })).status).toBe(409);
  });

  it('answers 404 for a document of another review', async () => {
    const { documentId } = await twoRevisions();
    const other = await publishOk({ files: [doc('docs/b.md', 'b\n')], new: true });

    const response = await mark(`/api/v1/reviews/${other.review.id}/documents/${documentId}`, {
      revision: 1,
    });

    expect(response.status).toBe(404);
  });

  it('answers 401 to a request that the provider does not identify', async () => {
    const { url } = await twoRevisions();

    expect((await mark(url, { revision: 1 }, { 'X-Test-User': '' })).status).toBe(401);
  });
});

describe('review pages', () => {
  it('answers 503 when the web client is not built', async () => {
    const response = await app.request('/r/r_any');

    expect(response.status).toBe(503);
  });

  it("serves the web client's page for a review", async () => {
    const webRoot = mkdtempSync(join(tmpdir(), 'doc-review-web-'));
    try {
      writeFileSync(join(webRoot, 'index.html'), '<!doctype html><title>doc-review</title>');
      app = makeApp({ webRoot });

      const response = await app.request('/r/r_any');

      expect(response.status).toBe(200);
      expect(await response.text()).toContain('<title>doc-review</title>');
    } finally {
      rmSync(webRoot, { recursive: true, force: true });
    }
  });
});
