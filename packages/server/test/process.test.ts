import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  answers,
  createSandbox,
  finished,
  occupyPort,
  runLauncher,
  SERVER_LAUNCHER,
  waitFor,
  type Finished,
  type Sandbox,
} from './processes';

let sandbox: Sandbox;
let server: ChildProcess | undefined;
let serverDone: Promise<Finished> | undefined;

beforeEach(async () => {
  sandbox = await createSandbox();
});

afterEach(async () => {
  if (server && server.exitCode === null) {
    server.kill('SIGTERM');
    await serverDone;
  }
  server = undefined;
  sandbox.remove();
});

/** Start the server in the sandbox, and wait until it records itself. */
async function startServer(): Promise<{ url: string; pid: number }> {
  server = spawn(process.execPath, [SERVER_LAUNCHER, '--port', String(sandbox.port)], {
    env: sandbox.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverDone = finished(server);
  const record = join(sandbox.dataDir, 'server.json');
  await waitFor(() => existsSync(record), 'server.json');
  return JSON.parse(readFileSync(record, 'utf8'));
}

/** Signal the started server to stop, and wait until it exits. */
async function stopServer(): Promise<Finished> {
  if (!server || !serverDone) throw new Error('No server was started.');
  server.kill('SIGTERM');
  return serverDone;
}

describe('doc-review-server', () => {
  it('records its address and process id, and answers there', async () => {
    const info = await startServer();

    expect(info).toEqual({ url: `http://127.0.0.1:${sandbox.port}`, pid: server?.pid });
    expect(await answers(info.url)).toBe(true);
  });

  // Linux routes all of 127.0.0.0/8 to the loopback interface, so 127.0.0.2 reaches a server that
  // listens on every interface but not one that listens on 127.0.0.1 only. A raw TCP connection
  // avoids the Host check, which could make a wrongly bound server look refused.
  it.runIf(process.platform === 'linux')('listens on 127.0.0.1 only', async () => {
    await startServer();

    const error = await new Promise<NodeJS.ErrnoException | undefined>((resolve) => {
      const socket = connect({ host: '127.0.0.2', port: sandbox.port });
      socket.once('connect', () => {
        socket.destroy();
        resolve(undefined);
      });
      socket.once('error', resolve);
    });

    expect(error?.code).toBe('ECONNREFUSED');
  });

  it('keeps the data directory and its secrets private to the account', async () => {
    await startServer();

    expect(statSync(sandbox.dataDir).mode & 0o777).toBe(0o700);
    for (const file of ['agent-token', 'cookie-key', 'server.json', 'doc-review.db']) {
      expect(statSync(join(sandbox.dataDir, file)).mode & 0o777, file).toBe(0o600);
    }
  });

  it('keeps its agent token across a restart', async () => {
    await startServer();
    const token = readFileSync(join(sandbox.dataDir, 'agent-token'), 'utf8');
    await stopServer();

    await startServer();

    expect(readFileSync(join(sandbox.dataDir, 'agent-token'), 'utf8')).toBe(token);
  });

  it('prints no SQLite warning', async () => {
    await startServer();
    const output = await stopServer();

    expect(output.stderr).not.toMatch(/ExperimentalWarning/);
  });

  it('removes its record when it stops cleanly', async () => {
    await startServer();

    const output = await stopServer();

    expect(output.code).toBe(0);
    expect(existsSync(join(sandbox.dataDir, 'server.json'))).toBe(false);
  });

  it('exits with an error that names a port already in use', async () => {
    const holder = await occupyPort(sandbox.port);
    try {
      const output = await runLauncher(SERVER_LAUNCHER, ['--port', String(sandbox.port)], {
        env: sandbox.env,
      });

      expect(output.code).toBe(1);
      expect(output.stderr).toContain(`Port ${sandbox.port}`);
      expect(existsSync(join(sandbox.dataDir, 'server.json'))).toBe(false);
    } finally {
      await holder.close();
    }
  });

  it('refuses to start when other accounts can read the agent token', async () => {
    mkdirSync(sandbox.dataDir, { recursive: true });
    writeFileSync(join(sandbox.dataDir, 'agent-token'), 'exposed\n', { mode: 0o644 });

    const output = await runLauncher(SERVER_LAUNCHER, ['--port', String(sandbox.port)], {
      env: sandbox.env,
    });

    expect(output.code).toBe(1);
    expect(output.stderr).toContain('readable by other accounts');
  });

  it.each(['abc', '0', '70000'])('refuses a --port that is not a port: %s', async (value) => {
    const output = await runLauncher(SERVER_LAUNCHER, ['--port', value], { env: sandbox.env });

    expect(output.code).toBe(1);
    expect(output.stderr).toContain(`--port must be a number from 1 to 65535, not ${value}.`);
  });

  it.each(['fake', 'constructor'])('accepts only the local provider: %s', async (name) => {
    const output = await runLauncher(SERVER_LAUNCHER, ['--provider', name], { env: sandbox.env });

    expect(output.code).toBe(1);
    expect(output.stderr).toContain(`Unknown provider: ${name}`);
  });
});

describe('doc-review-server stop', () => {
  it('stops the running server', async () => {
    const info = await startServer();

    const output = await runLauncher(SERVER_LAUNCHER, ['stop'], { env: sandbox.env });

    expect(output.code).toBe(0);
    expect(output.stdout).toContain(`Stopped the doc-review server at ${info.url}`);
    expect((await serverDone)?.code).toBe(0);
  });

  it('signals no process when no server answers at the recorded address', async () => {
    // A record that a crash left behind, whose process id now belongs to an
    // unrelated process.
    const unrelated = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)']);
    try {
      mkdirSync(sandbox.dataDir, { recursive: true });
      writeFileSync(
        join(sandbox.dataDir, 'server.json'),
        JSON.stringify({ url: `http://127.0.0.1:${sandbox.port}`, pid: unrelated.pid }),
      );

      const output = await runLauncher(SERVER_LAUNCHER, ['stop'], { env: sandbox.env });

      expect(output.stdout).toContain('No doc-review server is running.');
      expect(unrelated.exitCode).toBeNull();
      expect(unrelated.signalCode).toBeNull();
    } finally {
      unrelated.kill();
    }
  });
});
