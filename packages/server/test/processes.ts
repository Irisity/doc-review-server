// Helpers for tests that run the launchers in bin/ as real processes. The
// bundles they run come from scripts/test-bundle-setup.ts.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPOSITORY_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const SERVER_LAUNCHER = join(REPOSITORY_ROOT, 'bin/doc-review-server');
export const TOOL_LAUNCHER = join(REPOSITORY_ROOT, 'bin/doc-review');

/** A port that nothing listens on at the moment of the call. */
export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

/** Occupy a port until `close` is called. */
export async function occupyPort(port: number): Promise<{ close: () => Promise<void> }> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => resolve());
  });
  return { close: () => new Promise((resolve) => server.close(() => resolve())) };
}

/**
 * A temporary home folder and data directory, with the environment that
 * points the launchers at them. Nothing a test starts ever touches the
 * author's own home folder or server.
 */
export interface Sandbox {
  root: string;
  home: string;
  dataDir: string;
  port: number;
  env: NodeJS.ProcessEnv;
  remove(): void;
}

export async function createSandbox(): Promise<Sandbox> {
  const root = mkdtempSync(join(tmpdir(), 'doc-review-test-'));
  const home = join(root, 'home');
  const dataDir = join(root, 'data');
  const port = await freePort();
  return {
    root,
    home,
    dataDir,
    port,
    env: {
      PATH: process.env.PATH,
      HOME: home,
      DOC_REVIEW_DATA_DIR: dataDir,
      DOC_REVIEW_PORT: String(port),
    },
    remove: () => rmSync(root, { recursive: true, force: true }),
  };
}

export interface Finished {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Run a launcher to completion. */
export async function runLauncher(
  launcher: string,
  args: string[],
  options: { env: NodeJS.ProcessEnv; cwd?: string; input?: string },
): Promise<Finished> {
  const child = spawn(process.execPath, [launcher, ...args], {
    env: options.env,
    cwd: options.cwd ?? REPOSITORY_ROOT,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdin.end(options.input ?? '');
  return finished(child);
}

/** Collect a child's output until it exits. */
export function finished(child: ChildProcess): Promise<Finished> {
  let stdout = '';
  let stderr = '';
  child.stdout?.on('data', (chunk) => (stdout += chunk));
  child.stderr?.on('data', (chunk) => (stderr += chunk));
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

/** Wait until `check` returns true, or fail after `timeoutMs`. */
export async function waitFor(
  check: () => boolean | Promise<boolean>,
  what: string,
  timeoutMs = 10_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out waiting for ${what}.`);
}

/** Whether a doc-review server answers at `url`. */
export async function answers(url: string): Promise<boolean> {
  try {
    const response = await fetch(`${url}/api/version`, { signal: AbortSignal.timeout(1000) });
    return response.ok;
  } catch {
    return false;
  }
}
