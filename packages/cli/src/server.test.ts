import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect } from './server';

/**
 * A stand-in for `bin/doc-review-server`. It answers `GET /api/version` with
 * a valid proof for the agent token `token`, then writes `server.json` with
 * its own process id, or with the id in `FAKE_RECORDED_PID`. It records its
 * real process id in `launcher.pid`, so the test can stop it.
 */
const FAKE_LAUNCHER = `
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.env.DOC_REVIEW_DATA_DIR;
const port = Number(process.argv[3]);
writeFileSync(join(dir, 'launcher.pid'), String(process.pid));
createServer((request, response) => {
  const nonce = request.headers['doc-review-nonce'];
  const tokenProof = createHmac('sha256', 'token').update(String(nonce)).digest('hex');
  response.writeHead(200, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify({ version: '0.1.0', clientVersions: { min: '0.1.0' }, tokenProof }));
}).listen(port, '127.0.0.1', () => {
  const pid = process.env.FAKE_RECORDED_PID ? Number(process.env.FAKE_RECORDED_PID) : process.pid;
  writeFileSync(join(dir, 'server.json'), JSON.stringify({ url: 'http://127.0.0.1:' + port, pid }));
});
setTimeout(() => process.exit(0), 20000);
`;

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  return typeof address === 'object' && address ? address.port : 0;
}

describe('connect', () => {
  let root: string;
  let dataDir: string;
  let launcher: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'doc-review-connect-'));
    dataDir = join(root, 'data');
    mkdirSync(dataDir);
    writeFileSync(join(dataDir, 'agent-token'), 'token\n', { mode: 0o600 });
    launcher = join(root, 'launcher.mjs');
    writeFileSync(launcher, FAKE_LAUNCHER);
  });

  afterEach(() => {
    try {
      process.kill(Number(readFileSync(join(dataDir, 'launcher.pid'), 'utf8')), 'SIGTERM');
    } catch {
      // The launcher never started, or has exited.
    }
    rmSync(root, { recursive: true, force: true });
  });

  async function connectWith(recordedPid?: number) {
    const port = await freePort();
    return connect({
      dataDir,
      port,
      serverLauncher: launcher,
      env: {
        ...process.env,
        DOC_REVIEW_DATA_DIR: dataDir,
        ...(recordedPid !== undefined && { FAKE_RECORDED_PID: String(recordedPid) }),
      },
      startTimeoutMs: 10_000,
    });
  }

  it('reports the log when the server it started is the one recorded', async () => {
    const connection = await connectWith();

    expect(connection.startedLog).toBe(join(dataDir, 'server.log'));
  });

  it('reports no log when the recorded server is not the one it started', async () => {
    const connection = await connectWith(process.pid);

    expect(connection.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(connection).not.toHaveProperty('startedLog');
  });

  it('stops with the token error when the agent token cannot be read', async () => {
    const recordedPort = await freePort();
    writeFileSync(
      join(dataDir, 'server.json'),
      JSON.stringify({ url: `http://127.0.0.1:${recordedPort}`, pid: 1 }),
    );
    rmSync(join(dataDir, 'agent-token'));
    mkdirSync(join(dataDir, 'agent-token'));

    await expect(connectWith()).rejects.toThrow(/Could not read the agent token/);
    expect(existsSync(join(dataDir, 'launcher.pid'))).toBe(false);
  });
});
