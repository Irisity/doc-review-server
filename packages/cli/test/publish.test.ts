import { execFileSync } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createSandbox,
  occupyPort,
  runLauncher,
  SERVER_LAUNCHER,
  TOOL_LAUNCHER,
  type Sandbox,
} from '../../server/test/processes';

let sandbox: Sandbox;
let checkout: string;

beforeEach(async () => {
  sandbox = await createSandbox();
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
  write('docs/plan.md', '# Plan\n');
  write('docs/other.md', '# Other\n');
});

afterEach(async () => {
  await runLauncher(SERVER_LAUNCHER, ['stop'], { env: sandbox.env });
  sandbox.remove();
});

function write(path: string, content: string): void {
  writeFileSync(join(checkout, path), content);
}

function tool(...args: string[]) {
  return runLauncher(TOOL_LAUNCHER, args, { env: sandbox.env, cwd: checkout });
}

interface Published {
  review: { id: string; url: string; created: boolean; reopened: boolean };
  files: {
    repository: string;
    path: string;
    documentId: string;
    revision: number;
    skipped: boolean;
  }[];
  serverLog?: string;
}

async function publishJson(...args: string[]): Promise<Published> {
  const output = await tool('publish', '--json', ...args);
  expect(output.code, output.stderr).toBe(0);
  return JSON.parse(output.stdout) as Published;
}

describe('doc-review publish', () => {
  it('starts a server when none runs, and prints the link and the log path', async () => {
    const output = await tool('publish', 'docs/plan.md');

    expect(output.code, output.stderr).toBe(0);
    const url = `http://127.0.0.1:${sandbox.port}`;
    expect(output.stdout).toContain(`Started a doc-review server at ${url}.`);
    expect(output.stdout).toContain(join(sandbox.dataDir, 'server.log'));
    expect(output.stdout).toMatch(new RegExp(`Review r_[a-z2-7]{26}: ${url}/r/r_[a-z2-7]{26}`));
    expect(output.stdout).toContain('Published docs/plan.md in Irisity/example as revision 1.');
  });

  it("adds the server's log path to --json output only when it started the server", async () => {
    const started = await publishJson('docs/plan.md');
    expect(started.serverLog).toBe(join(sandbox.dataDir, 'server.log'));

    const reused = await publishJson('docs/other.md');
    expect(reused).not.toHaveProperty('serverLog');
  });

  it('uses the running server on the next command', async () => {
    await tool('publish', 'docs/plan.md');

    const output = await tool('publish', 'docs/other.md');

    expect(output.code, output.stderr).toBe(0);
    expect(output.stdout).not.toContain('Started a doc-review server');
  });

  it('shares one server when two commands start one at the same moment', async () => {
    const [one, two] = await Promise.all([
      tool('publish', 'docs/plan.md'),
      tool('publish', '--new', 'docs/other.md'),
    ]);

    expect(one.code, one.stderr).toBe(0);
    expect(two.code, two.stderr).toBe(0);
    const url = `http://127.0.0.1:${sandbox.port}/r/`;
    expect(one.stdout).toContain(url);
    expect(two.stdout).toContain(url);
  });

  it('names documents by the origin remote and the path from the root', async () => {
    const published = await publishJson(join(checkout, 'docs', 'plan.md'));

    expect(published.files[0]).toMatchObject({
      repository: 'Irisity/example',
      path: 'docs/plan.md',
    });
  });

  it('skips a file that has not changed, and names it', async () => {
    await tool('publish', 'docs/plan.md');

    const output = await tool('publish', 'docs/plan.md');

    expect(output.code, output.stderr).toBe(0);
    expect(output.stdout).toContain(
      'Skipped docs/plan.md in Irisity/example, because it matches revision 1.',
    );
  });

  it('finds the review again from any of its files', async () => {
    const first = await publishJson('docs/plan.md', 'docs/other.md');
    write('docs/other.md', '# Other, changed\n');

    const again = await publishJson('docs/other.md');

    expect(again.review.id).toBe(first.review.id);
    expect(again.files[0]).toMatchObject({ revision: 2, skipped: false });
  });

  it('prints a link to the diff of what changed when it reopens a closed review', async () => {
    const first = await publishJson('docs/plan.md');
    const closed = await tool('close', first.review.id);
    expect(closed.code, closed.stderr).toBe(0);
    write('docs/plan.md', '# Plan, changed\n');

    const output = await tool('publish', 'docs/plan.md');

    expect(output.code, output.stderr).toBe(0);
    const documentId = first.files[0].documentId;
    expect(output.stdout).toContain(
      `Review ${first.review.id}: ${first.review.url}?document=${documentId}&revision=2&compare=1\n`,
    );
    expect(output.stdout).toContain(
      'The link opens the diff of docs/plan.md in Irisity/example from revision 1 to 2.',
    );
  });

  it('starts a fresh review with --new', async () => {
    const first = await publishJson('docs/plan.md');

    const fresh = await publishJson('--new', 'docs/plan.md');

    expect(fresh.review.created).toBe(true);
    expect(fresh.review.id).not.toBe(first.review.id);
  });

  it('publishes to the review that --review names', async () => {
    const target = await publishJson('docs/plan.md');
    await publishJson('--new', 'docs/other.md');

    const published = await publishJson('--review', target.review.id, 'docs/other.md');

    expect(published.review.id).toBe(target.review.id);
  });

  it('stores the --note on the new revision', async () => {
    const published = await publishJson('--note', 'First draft', 'docs/plan.md');

    const token = readFileSync(join(sandbox.dataDir, 'agent-token'), 'utf8').trim();
    const response = await fetch(`${published.review.url.replace('/r/', '/api/v1/reviews/')}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const review = (await response.json()) as { documents: { revisions: { note?: string }[] }[] };
    expect(review.documents[0].revisions[0].note).toBe('First draft');
  });

  it('explains a review id that names no review, and the parameter it names', async () => {
    const output = await tool('publish', '--review', 'r_unknown', 'docs/plan.md');

    expect(output.code).toBe(1);
    expect(output.stderr).toBe(
      'No review r_unknown exists.\n  review: Names no review of yours.\n',
    );
  });

  it('says plainly that a file does not exist', async () => {
    const output = await tool('publish', 'docs/missing.md');

    expect(output.code).toBe(1);
    expect(output.stderr.trim()).toBe('Could not read docs/missing.md, because it does not exist.');
  });

  it('refuses a file that is not UTF-8', async () => {
    writeFileSync(join(checkout, 'docs', 'bad.md'), Buffer.from([0x23, 0x20, 0xff, 0x0a]));

    const output = await tool('publish', 'docs/bad.md');

    expect(output.code).toBe(1);
    expect(output.stderr.trim()).toBe('docs/bad.md is not UTF-8 text.');
  });

  it('refuses a blank --note', async () => {
    const output = await tool('publish', '--note', '   ', 'docs/plan.md');

    expect(output.code).toBe(2);
    expect(output.stderr).toContain('--note needs a text that is not blank');
  });

  it.each(['abc', '0', '70000'])(
    'refuses a DOC_REVIEW_PORT that is not a port: %s',
    async (value) => {
      const output = await runLauncher(TOOL_LAUNCHER, ['publish', 'docs/plan.md'], {
        env: { ...sandbox.env, DOC_REVIEW_PORT: value },
        cwd: checkout,
      });

      expect(output.code).toBe(2);
      expect(output.stderr).toContain(
        `DOC_REVIEW_PORT must be a number from 1 to 65535, not ${value}.`,
      );
    },
  );

  it('refuses --review together with --new', async () => {
    const output = await tool('publish', '--new', '--review', 'r_x', 'docs/plan.md');

    expect(output.code).toBe(2);
    expect(output.stderr).toContain('either --review or --new');
  });

  it('refuses two arguments that name the same document', async () => {
    const output = await tool('publish', 'docs/plan.md', './docs/plan.md');

    expect(output.code).toBe(2);
    expect(output.stderr).toContain('name the same document');
  });

  it('explains a taken port with both fixes', async () => {
    const holder = await occupyPort(sandbox.port);
    try {
      const output = await tool('publish', 'docs/plan.md');

      expect(output.code).toBe(1);
      expect(output.stderr).toContain(`Port ${sandbox.port} on 127.0.0.1 is already in use`);
      expect(output.stderr).toContain(`free port ${sandbox.port}`);
      expect(output.stderr).toContain('doc-review-server --port <n>');
    } finally {
      await holder.close();
    }
  });
});

describe('doc-review publish with images', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7, 7]);
  const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

  /** Fetch a path of the server with the agent token. */
  async function serverGet(path: string): Promise<Response> {
    const token = readFileSync(join(sandbox.dataDir, 'agent-token'), 'utf8').trim();
    return fetch(`http://127.0.0.1:${sandbox.port}${path}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
  }

  async function revisionImages(published: Published, index = 0) {
    const file = published.files[index];
    const response = await serverGet(
      `/api/v1/reviews/${published.review.id}/documents/${file.documentId}/revisions/${file.revision}`,
    );
    return ((await response.json()) as { images: Record<string, string> }).images;
  }

  it('uploads the local images that markdown and HTML documents name, and the server serves them', async () => {
    mkdirSync(join(checkout, 'docs', 'img'));
    writeFileSync(join(checkout, 'docs', 'img', 'chart.png'), PNG);
    write('docs/plan.md', '# Plan\n\n![chart](img/chart.png)\n');
    write('docs/report.html', '<p><img src="/docs/img/chart.png" alt="chart"></p>');

    const published = await publishJson('docs/plan.md', 'docs/report.html');

    expect(await revisionImages(published, 0)).toEqual({ 'img/chart.png': sha256(PNG) });
    expect(await revisionImages(published, 1)).toEqual({ '/docs/img/chart.png': sha256(PNG) });
    const image = await serverGet(`/api/v1/reviews/${published.review.id}/images/${sha256(PNG)}`);
    expect(Buffer.from(await image.arrayBuffer())).toEqual(PNG);
  });

  it('publishes a new revision when only an image changed', async () => {
    writeFileSync(join(checkout, 'docs', 'chart.png'), PNG);
    write('docs/plan.md', '![chart](chart.png)\n');
    await publishJson('docs/plan.md');
    const changed = Buffer.concat([PNG, Buffer.from([8])]);
    writeFileSync(join(checkout, 'docs', 'chart.png'), changed);

    const published = await publishJson('docs/plan.md');

    expect(published.files[0]).toMatchObject({ revision: 2, skipped: false });
    expect(await revisionImages(published)).toEqual({ 'chart.png': sha256(changed) });
  });

  it('warns about each image it refuses, and still publishes a markdown document', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'doc-review-outside-'));
    try {
      writeFileSync(join(outside, 'secret.png'), PNG);
      symlinkSync(join(outside, 'secret.png'), join(checkout, 'docs', 'linked.png'));
      writeFileSync(join(checkout, 'docs', 'key.png'), 'ssh-ed25519 AAAA private\n');
      writeFileSync(join(checkout, 'docs', 'huge.png'), PNG);
      truncateSync(join(checkout, 'docs', 'huge.png'), 10 * 1024 * 1024 + 1);
      write(
        'docs/plan.md',
        '![a](../../a.png) ![b](linked.png) ![c](key.png) ![d](missing.png) ![e](huge.png)\n',
      );

      const output = await tool('publish', '--json', 'docs/plan.md');

      expect(output.code, output.stderr).toBe(0);
      expect(output.stderr.trim().split('\n')).toEqual([
        "docs/plan.md: The image ../../a.png will not load, because it names no file inside the document's repository.",
        "docs/plan.md: The image linked.png will not load, because the file it names leads outside the document's repository.",
        'docs/plan.md: The image key.png will not load, because the file holds no PNG, JPEG, GIF, WebP or SVG image.',
        'docs/plan.md: The image missing.png will not load, because the file does not exist.',
        'docs/plan.md: The image huge.png will not load, because the file is larger than 10 MB.',
      ]);
      const published = JSON.parse(output.stdout) as Published;
      expect(await revisionImages(published)).toEqual({});
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  // Root reads a file with mode 0o000, so the refusal cannot happen there.
  it.skipIf(process.getuid?.() === 0)(
    'warns about an image it cannot read, and still publishes the document',
    async () => {
      writeFileSync(join(checkout, 'docs', 'locked.png'), PNG);
      chmodSync(join(checkout, 'docs', 'locked.png'), 0o000);
      write('docs/plan.md', '![locked](locked.png)\n');

      const output = await tool('publish', '--json', 'docs/plan.md');

      expect(output.code, output.stderr).toBe(0);
      const lines = output.stderr.trim().split('\n');
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('docs/plan.md: The image locked.png will not load, because');
      expect(await revisionImages(JSON.parse(output.stdout) as Published)).toEqual({});
    },
  );

  it("refuses an image outside the document's folder for a document outside any repository", async () => {
    const notes = join(sandbox.root, 'notes');
    mkdirSync(join(notes, 'inner'), { recursive: true });
    writeFileSync(join(sandbox.root, 'above.png'), PNG);
    writeFileSync(join(notes, 'inner', 'ok.png'), PNG);
    writeFileSync(join(notes, 'idea.md'), '![up](../above.png) ![ok](inner/ok.png)\n');

    const output = await runLauncher(TOOL_LAUNCHER, ['publish', '--json', 'idea.md'], {
      env: sandbox.env,
      cwd: notes,
    });

    expect(output.code, output.stderr).toBe(0);
    expect(output.stderr.trim()).toBe(
      "idea.md: The image ../above.png will not load, because it names no file inside the document's folder.",
    );
    expect(await revisionImages(JSON.parse(output.stdout) as Published)).toEqual({
      'inner/ok.png': sha256(PNG),
    });
  });
});

describe('doc-review and the server version', () => {
  let fake: Server;

  /** Run a fake server that `server.json` points the tool at. */
  async function fakeServer(
    handle: (request: IncomingMessage, response: ServerResponse) => void,
  ): Promise<void> {
    fake = createServer(handle);
    await new Promise<void>((resolve) => fake.listen(sandbox.port, '127.0.0.1', () => resolve()));
    mkdirSync(sandbox.dataDir, { recursive: true });
    writeFileSync(
      join(sandbox.dataDir, 'server.json'),
      JSON.stringify({ url: `http://127.0.0.1:${sandbox.port}`, pid: process.pid }),
    );
    writeFileSync(join(sandbox.dataDir, 'agent-token'), 'token\n', { mode: 0o600 });
  }

  function json(
    response: ServerResponse,
    status: number,
    body: unknown,
    type = 'application/json',
  ) {
    response.writeHead(status, { 'Content-Type': type });
    response.end(JSON.stringify(body));
  }

  /** The `GET /api/version` answer of a fake server that holds the agent token `token`. */
  function versionJson(
    request: IncomingMessage,
    response: ServerResponse,
    body: { version: string; clientVersions: { min: string } },
  ) {
    const nonce = request.headers['doc-review-nonce'];
    const proof =
      typeof nonce === 'string'
        ? { tokenProof: createHmac('sha256', 'token').update(nonce).digest('hex') }
        : {};
    json(response, 200, { ...body, ...proof });
  }

  afterEach(async () => {
    // The stop in the outer afterEach must not signal this test process,
    // whose id the fake record carries.
    writeFileSync(join(sandbox.dataDir, 'server.json'), '{}');
    await new Promise<void>((resolve) => fake.close(() => resolve()));
  });

  it('stops with the update instruction when the server no longer supports it', async () => {
    let published = false;
    await fakeServer((request, response) => {
      if (request.url === '/api/version') {
        versionJson(request, response, { version: '0.3.0', clientVersions: { min: '0.2.0' } });
      } else {
        published = true;
        json(response, 500, {});
      }
    });

    const output = await tool('publish', 'docs/plan.md');

    expect(output.code).toBe(1);
    expect(output.stderr).toContain('git pull and then npm run build');
    expect(published).toBe(false);
  });

  it("passes on the server's update command from a 426", async () => {
    await fakeServer((request, response) => {
      if (request.url === '/api/version') {
        versionJson(request, response, { version: '0.1.0', clientVersions: { min: '0.1.0' } });
      } else {
        json(
          response,
          426,
          { title: 'Tool too old', status: 426, detail: 'Update the tool: run this.' },
          'application/problem+json',
        );
      }
    });

    const output = await tool('publish', 'docs/plan.md');

    expect(output.code).toBe(1);
    expect(output.stderr.trim()).toBe('Update the tool: run this.');
  });

  it('warns when the server is newer, and still publishes', async () => {
    await fakeServer((request, response) => {
      if (request.url === '/api/version') {
        versionJson(request, response, { version: '0.9.0', clientVersions: { min: '0.1.0' } });
      } else {
        json(response, 200, {
          review: {
            id: 'r_x',
            title: 'plan.md',
            state: 'open',
            url: 'http://x/r/r_x',
            created: true,
            reopened: false,
          },
          files: [
            {
              repository: 'Irisity/example',
              path: 'docs/plan.md',
              documentId: 'd_x',
              revision: 1,
              skipped: false,
            },
          ],
        });
      }
    });

    const output = await tool('publish', 'docs/plan.md');

    expect(output.code, output.stderr).toBe(0);
    expect(output.stderr).toContain('newer than this tool');
    expect(output.stdout).toContain('Published docs/plan.md');
  });

  it.each([
    ['a wrong proof', { tokenProof: 'f'.repeat(64) }],
    ['no proof', {}],
  ])('does not send its token to a server that gives %s', async (_name, extra) => {
    const authorizations: (string | undefined)[] = [];
    await fakeServer((request, response) => {
      authorizations.push(request.headers.authorization);
      json(response, 200, { version: '0.1.0', clientVersions: { min: '0.1.0' }, ...extra });
    });

    const output = await tool('publish', 'docs/plan.md');

    expect(output.code).toBe(1);
    expect(output.stderr).toContain(`Port ${sandbox.port} on 127.0.0.1 is already in use`);
    expect(authorizations.filter((value) => value !== undefined)).toEqual([]);
  });
});
