// The end-to-end tests' fixtures. Each test gets a server of its own, with a
// fake sign-in provider, a temporary data directory and a free port, and a
// git checkout that the agent publishes from. Browsers act as reviewers, each
// named by the X-Test-User header of its browser context. The agent is played
// through the real doc-review tool, which finds the server through the data
// directory's server.json.
import { test as base, expect, type Browser, type Page } from '@playwright/test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createSandbox,
  finished,
  REPOSITORY_ROOT,
  runLauncher,
  TOOL_LAUNCHER,
  waitFor,
  type Finished,
  type Sandbox,
} from '../packages/server/test/processes';

export { expect, REPOSITORY_ROOT };

const FAKE_SERVER = join(REPOSITORY_ROOT, 'e2e/dist/fake-server.mjs');

/** The agent, played through the doc-review tool in the checkout. */
export interface Agent {
  /** The git checkout the agent works in. */
  checkout: string;
  /** Write a file of the checkout, with a path from its root. */
  write(path: string, content: string): void;
  /** Run the tool, with `input` on its standard input, and fail the test unless it succeeds. */
  run(args: string[], input?: string): Promise<string>;
  /** Run the tool and return how it finished, whatever that was. */
  tryRun(args: string[], input?: string): Promise<Finished>;
  /** Start `doc-review watch` on `target`. The test's end stops it. */
  watch(target: string): Watch;
}

/** A running `doc-review watch`, with the events it has printed so far. */
export interface Watch {
  events: Record<string, unknown>[];
  /** Wait until the watch has printed an event of `type`, and return the newest such event. */
  next(type: string): Promise<Record<string, unknown>>;
  exit: Promise<Finished>;
}

interface Fixtures {
  sandbox: Sandbox;
  server: { url: string };
  agent: Agent;
  /** Open a page as the reviewer `name`, in a browser context of its own. */
  reviewer: (name: string) => Promise<Page>;
}

export const test = base.extend<Fixtures>({
  // Playwright requires the destructured fixtures argument even when empty.
  // eslint-disable-next-line no-empty-pattern
  sandbox: async ({}, use) => {
    const sandbox = await createSandbox();
    await use(sandbox);
    sandbox.remove();
  },

  server: async ({ sandbox }, use) => {
    const child = spawn(process.execPath, [FAKE_SERVER, sandbox.dataDir, String(sandbox.port)], {
      env: sandbox.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await listening(child);
    await use({ url: `http://127.0.0.1:${sandbox.port}` });
    child.kill('SIGTERM');
  },

  agent: async ({ sandbox, server }, use) => {
    void server;
    const checkout = join(sandbox.root, 'checkout');
    mkdirSync(checkout, { recursive: true });
    execFileSync('git', ['init', '-q', checkout]);
    execFileSync('git', [
      '-C',
      checkout,
      'remote',
      'add',
      'origin',
      'git@github.com:Irisity/example.git',
    ]);
    const tryRun = (args: string[], input?: string) =>
      runLauncher(TOOL_LAUNCHER, args, { env: sandbox.env, cwd: checkout, input });
    const watches: ChildProcess[] = [];
    const watch = (target: string): Watch => {
      const child = spawn(process.execPath, [TOOL_LAUNCHER, 'watch', target], {
        env: sandbox.env,
        cwd: checkout,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      watches.push(child);
      const events: Record<string, unknown>[] = [];
      let partial = '';
      child.stdout!.on('data', (chunk: Buffer) => {
        const lines = (partial + chunk.toString('utf8')).split('\n');
        partial = lines.pop()!;
        for (const line of lines) events.push(JSON.parse(line) as Record<string, unknown>);
      });
      return {
        events,
        exit: finished(child),
        async next(type) {
          await waitFor(() => events.some((event) => event.type === type), `a ${type} event`);
          return events.findLast((event) => event.type === type)!;
        },
      };
    };
    await use({
      watch,
      checkout,
      write: (path, content) => {
        mkdirSync(join(checkout, path, '..'), { recursive: true });
        writeFileSync(join(checkout, path), content);
      },
      tryRun,
      run: async (args, input) => {
        const result = await tryRun(args, input);
        expect(result.code, `doc-review ${args.join(' ')}: ${result.stderr}`).toBe(0);
        return result.stdout;
      },
    });
    for (const child of watches) child.kill();
  },

  reviewer: async ({ browser, server }, use) => {
    const contexts: Awaited<ReturnType<Browser['newContext']>>[] = [];
    await use(async (name) => {
      const context = await browser.newContext({
        baseURL: server.url,
        extraHTTPHeaders: { 'X-Test-User': name },
      });
      contexts.push(context);
      return context.newPage();
    });
    await Promise.all(contexts.map((context) => context.close()));
  },
});

/** Wait until the fake server says it listens, or fail with what it printed. */
function listening(child: ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(
      () => reject(new Error(`The server did not start:\n${output}`)),
      15_000,
    );
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.includes('listening on')) {
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout?.on('data', read);
    child.stderr?.on('data', read);
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`The server exited with ${code}:\n${output}`));
    });
  });
}
