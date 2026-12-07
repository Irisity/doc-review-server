import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createSandbox,
  finished,
  runLauncher,
  SERVER_LAUNCHER,
  TOOL_LAUNCHER,
  waitFor,
  type Sandbox,
} from '../../server/test/processes';

// watch, wait and close, run as real processes against a server the tool
// starts, in a sandbox whose home folder holds the saved cursors.

let sandbox: Sandbox;
let checkout: string;
let watches: ChildProcess[];

beforeEach(async () => {
  sandbox = await createSandbox();
  watches = [];
  checkout = join(sandbox.root, 'checkout');
  mkdirSync(join(checkout, 'docs'), { recursive: true });
  execFileSync('git', ['init', '-q', checkout]);
  execFileSync('git', [
    '-C',
    checkout,
    'remote',
    'add',
    'origin',
    'git@github.com:Irisity/example.git',
  ]);
  writeFileSync(
    join(checkout, 'docs/plan.md'),
    '# Plan\n\nThe probe runs every 30 seconds.\n\nThe cache keeps an hour.\n',
  );
});

afterEach(async () => {
  for (const watch of watches) watch.kill();
  await runLauncher(SERVER_LAUNCHER, ['stop'], { env: sandbox.env });
  sandbox.remove();
});

function tool(args: string[], input?: string) {
  return runLauncher(TOOL_LAUNCHER, args, { env: sandbox.env, cwd: checkout, input });
}

interface Published {
  review: { id: string; url: string; title: string };
  files: { documentId: string; revision: number }[];
}

async function publish(...args: string[]): Promise<Published> {
  const output = await tool(['publish', '--json', ...args]);
  expect(output.code, output.stderr).toBe(0);
  return JSON.parse(output.stdout) as Published;
}

function api(published: Published, path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${new URL(published.review.url).origin}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init.headers },
  });
}

/** Start a thread as the author's browser would. */
async function startThread(published: Published, body: string, sentToAgent = true) {
  const response = await api(published, `/api/v1/reviews/${published.review.id}/comments`, {
    method: 'POST',
    body: JSON.stringify({
      documentId: published.files[0].documentId,
      revision: published.files[0].revision,
      body,
      sentToAgent,
      anchor: { quote: 'every 30 seconds', prefix: '', suffix: '', offset: 0 },
    }),
  });
  expect(response.status, await response.clone().text()).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

/** A running `watch`, with the JSON lines it has printed so far. */
function startWatch(target: string) {
  const child = spawn(process.execPath, [TOOL_LAUNCHER, 'watch', target], {
    env: sandbox.env,
    cwd: checkout,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  watches.push(child);
  const lines: Record<string, unknown>[] = [];
  let partial = '';
  child.stdout!.on('data', (chunk: Buffer) => {
    partial += chunk.toString('utf8');
    const complete = partial.split('\n');
    partial = complete.pop()!;
    for (const line of complete) lines.push(JSON.parse(line) as Record<string, unknown>);
  });
  const exit = finished(child);
  return {
    lines,
    exit,
    async until(count: number, what: string) {
      await waitFor(() => lines.length >= count, what);
    },
  };
}

/** Mark the published revision as reviewed, as the author's browser would. */
async function markReviewed(published: Published) {
  const { documentId, revision } = published.files[0];
  const response = await api(
    published,
    `/api/v1/reviews/${published.review.id}/documents/${documentId}/checkpoint`,
    { method: 'POST', body: JSON.stringify({ revision }) },
  );
  expect(response.status, await response.clone().text()).toBe(200);
}

function cursorOf(reviewId: string): number | undefined {
  const path = join(sandbox.home, '.local/state/doc-review/cursors', reviewId);
  return existsSync(path) ? Number(readFileSync(path, 'utf8')) : undefined;
}

describe('doc-review watch', () => {
  it('prints each event the agent acts on as one JSON line, and saves the cursor', async () => {
    const published = await publish('docs/plan.md');
    const watch = startWatch(published.review.id);
    // The watch's own connection makes the page show the agent as watching.
    await waitFor(async () => {
      const response = await api(published, `/api/v1/reviews/${published.review.id}/comments`);
      return response.ok;
    }, 'the server');
    await new Promise((resolve) => setTimeout(resolve, 300));

    await startThread(published, 'Between us.', false);
    const thread = await startThread(published, 'Why every 30 seconds?\nIt was 5 min.');
    await watch.until(1, 'the comment event');

    expect(watch.lines).toEqual([
      {
        v: 1,
        seq: expect.any(Number),
        type: 'comment.created',
        review: published.review.id,
        comment: thread,
        thread,
        repository: 'Irisity/example',
        document: 'docs/plan.md',
        documentId: published.files[0].documentId,
        revision: 1,
        lines: [3, 3],
        anchor: 'placed',
        quote: 'every 30 seconds',
        author: { name: expect.any(String), kind: 'human' },
        sentToAgent: true,
        reviewer_text: 'Why every 30 seconds?\nIt was 5 min.',
      },
    ]);
    await waitFor(() => cursorOf(published.review.id) === watch.lines[0].seq, 'the cursor');
  });

  it('first replays the unanswered comments, and a new watch repeats only those', async () => {
    const published = await publish('docs/plan.md');
    const first = await startThread(published, 'Unanswered.');
    const answered = await startThread(published, 'Answered.');

    const watch = startWatch(published.review.id);
    await watch.until(2, 'the outstanding comments');
    const answeredSeq = watch.lines.find((line) => line.comment === answered)!.seq;
    const reply = await tool(['reply', '--seq', String(answeredSeq), answered], 'Planned.\n');
    expect(reply.code, reply.stderr).toBe(0);
    watch.lines.length = 0;
    const later = await startThread(published, 'Later.');
    await watch.until(1, 'the later comment');
    watches[0].kill();
    await watch.exit;

    const again = startWatch(published.review.id);
    await again.until(2, 'the replay');
    await new Promise((resolve) => setTimeout(resolve, 300));

    expect(again.lines.map((line) => line.comment)).toEqual([first, later]);
  });

  it('prints a line when a reviewer marks a revision as reviewed', async () => {
    const published = await publish('docs/plan.md');
    await startThread(published, 'Still open.');
    const watch = startWatch(published.review.id);
    await watch.until(1, 'the outstanding comment');

    await markReviewed(published);
    await watch.until(2, 'the revision.reviewed event');

    expect(watch.lines[1]).toEqual({
      v: 1,
      seq: expect.any(Number),
      type: 'revision.reviewed',
      review: published.review.id,
      documentId: published.files[0].documentId,
      repository: 'Irisity/example',
      document: 'docs/plan.md',
      revision: 1,
      by: { name: expect.any(String), kind: 'human' },
      openThreads: 1,
    });
  });

  it("takes one of the review's files in place of its id", async () => {
    const published = await publish('docs/plan.md');
    const thread = await startThread(published, 'Waiting.');

    const watch = startWatch('docs/plan.md');
    await watch.until(1, 'the outstanding comment');

    expect(watch.lines[0]).toMatchObject({ review: published.review.id, comment: thread });
  });

  it('exits after the review closes', async () => {
    const published = await publish('docs/plan.md');
    const watch = startWatch(published.review.id);
    await new Promise((resolve) => setTimeout(resolve, 500));

    const closed = await tool(['close', 'docs/plan.md']);
    expect(closed.code, closed.stderr).toBe(0);
    expect(closed.stdout).toBe(`Closed review ${published.review.id}.\n`);

    const exit = await watch.exit;
    expect(exit.code).toBe(0);
    expect(watch.lines.map((line) => line.type)).toEqual(['review.closed']);
  });

  it('stops with an error on a closed review', async () => {
    const published = await publish('docs/plan.md');
    await tool(['close', published.review.id]);

    const output = await tool(['watch', published.review.id]);

    expect(output.code).toBe(1);
    expect(output.stderr).toContain('The review is closed');
  });

  it('reconnects after the server restarts, and misses no event', async () => {
    const published = await publish('docs/plan.md');
    const watch = startWatch(published.review.id);
    await new Promise((resolve) => setTimeout(resolve, 500));

    const stopped = await runLauncher(SERVER_LAUNCHER, ['stop'], { env: sandbox.env });
    expect(stopped.code, stopped.stderr).toBe(0);
    // The watch starts a server again on its own.
    await waitFor(
      async () => (await tool(['comments', '--json', published.review.id])).code === 0,
      'a server again',
      20_000,
    );
    const thread = await startThread(published, 'After the restart.');

    await watch.until(1, 'the comment after the restart');
    expect(watch.lines[0]).toMatchObject({ comment: thread });
  });
});

describe('doc-review wait', () => {
  it('prints the events after --after and saves that number as the cursor', async () => {
    const published = await publish('docs/plan.md');
    await startThread(published, 'First.');
    const listed = await tool(['comments', '--json', published.review.id]);
    const firstSeq = (JSON.parse(listed.stdout) as { threads: { latestSeq: number }[] }).threads[0]
      .latestSeq;
    const second = await startThread(published, 'Second.');

    const output = await tool([
      'wait',
      '--after',
      String(firstSeq),
      '--timeout',
      '0',
      'docs/plan.md',
    ]);

    expect(output.code, output.stderr).toBe(0);
    const lines = output.stdout
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(lines).toEqual([expect.objectContaining({ type: 'comment.created', comment: second })]);
    expect(cursorOf(published.review.id)).toBe(firstSeq);
  });

  it('starts from the saved cursor with the outstanding work when given no --after', async () => {
    const published = await publish('docs/plan.md');
    const waiting = await startThread(published, 'Unanswered.');
    const seq = (await tool(['wait', '--timeout', '0', published.review.id])).stdout;
    const handled = (JSON.parse(seq) as { seq: number }).seq;
    await tool(['wait', '--after', String(handled), '--timeout', '0', published.review.id]);

    const output = await tool(['wait', '--timeout', '0', published.review.id]);

    expect(output.code, output.stderr).toBe(0);
    expect(JSON.parse(output.stdout)).toMatchObject({ comment: waiting, seq: handled });
  });

  it('waits for the next event', async () => {
    const published = await publish('docs/plan.md');
    const pending = tool(['wait', '--timeout', '30', published.review.id]);
    await new Promise((resolve) => setTimeout(resolve, 1500));

    const thread = await startThread(published, 'While waiting.');

    const output = await pending;
    expect(output.code, output.stderr).toBe(0);
    expect(JSON.parse(output.stdout)).toMatchObject({ comment: thread });
  });

  it('prints a revision.reviewed event', async () => {
    const published = await publish('docs/plan.md');
    await markReviewed(published);

    const output = await tool(['wait', '--after', '0', '--timeout', '0', published.review.id]);

    expect(output.code, output.stderr).toBe(0);
    expect(JSON.parse(output.stdout)).toMatchObject({
      type: 'revision.reviewed',
      document: 'docs/plan.md',
      revision: 1,
      by: { kind: 'human' },
      openThreads: 0,
    });
  });

  it('exits with nothing printed once the timeout passes', async () => {
    const published = await publish('docs/plan.md');

    const output = await tool(['wait', '--timeout', '1', published.review.id]);

    expect(output).toMatchObject({ code: 0, stdout: '' });
  });

  it('rejects an --after that is not a sequence number', async () => {
    const output = await tool(['wait', '--after', 'seven', 'r_abc']);

    expect(output.code).toBe(2);
    expect(output.stderr).toContain('--after must be a whole number');
  });
});

describe('doc-review publish --title', () => {
  it('names a new review, and renames it on a later publish', async () => {
    const created = await publish('--title', 'Probe interval plan', 'docs/plan.md');
    expect(created.review.title).toBe('Probe interval plan');

    const renamed = await publish('--title', 'Probe and cache plan', 'docs/plan.md');

    expect(renamed.review).toMatchObject({ id: created.review.id, title: 'Probe and cache plan' });
  });
});
