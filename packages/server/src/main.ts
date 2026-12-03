import { createAdaptorServer } from '@hono/node-server';
import { VERSION } from '@doc-review/core';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createApp } from './app';
import {
  AGENT_TOKEN_FILE,
  COOKIE_KEY_FILE,
  DATABASE_FILE,
  dataDirPath,
  prepareDataDir,
  readOrCreateSecret,
  readServerInfo,
  removeServerInfo,
  writeServerInfo,
} from './data-dir';
import { localProvider, type SignInProvider } from './provider';
import { Store } from './store';

const DEFAULT_PORT = 6380;

const HELP = `Usage:
  doc-review-server [--provider local] [--port <n>]
  doc-review-server stop

Runs the doc-review server on 127.0.0.1, or stops the one that runs.

Options:
  --provider <name>  The sign-in provider. Only local exists, which is the default.
  --port <n>         The port to listen on. Defaults to ${DEFAULT_PORT}.
  --version          Print the version.
  --help             Print this help.

Environment:
  DOC_REVIEW_DATA_DIR  The data directory. Defaults to ~/.local/share/doc-review-server.
`;

/** Each provider that `--provider` can select, by name. */
const PROVIDERS: Record<string, () => SignInProvider> = {
  local: () => localProvider(),
};

/** A failure to report as one line on standard error, without a stack. */
class UsageError extends Error {}

export async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      provider: { type: 'string', default: 'local' },
      port: { type: 'string' },
      version: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (values.version) {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  const dataDir = dataDirPath();
  if (positionals.length === 1 && positionals[0] === 'stop') return stop(dataDir);
  if (positionals.length > 0) {
    throw new UsageError(
      `Unknown command: ${positionals.join(' ')}. Run doc-review-server --help.`,
    );
  }

  const makeProvider = Object.hasOwn(PROVIDERS, values.provider)
    ? PROVIDERS[values.provider]
    : undefined;
  if (!makeProvider) {
    throw new UsageError(
      `Unknown provider: ${values.provider}. The providers are: ${Object.keys(PROVIDERS).join(', ')}.`,
    );
  }
  const port = values.port === undefined ? DEFAULT_PORT : Number(values.port);
  if (!/^\d+$/.test(values.port ?? '1') || port < 1 || port > 65535) {
    throw new UsageError(`--port must be a number from 1 to 65535, not ${values.port}.`);
  }
  return run(makeProvider(), port, dataDir);
}

async function run(provider: SignInProvider, port: number, dataDir: string): Promise<number> {
  // Every file the server creates is readable only by this account, the
  // database included.
  process.umask(0o077);
  let agentToken: string;
  let store: Store;
  try {
    prepareDataDir(dataDir);
    agentToken = readOrCreateSecret(join(dataDir, AGENT_TOKEN_FILE));
    // The key signs nothing until reviewer and owner cookies arrive. Creating
    // it now means a later server signs with the key this one created.
    readOrCreateSecret(join(dataDir, COOKIE_KEY_FILE));
    store = new Store(join(dataDir, DATABASE_FILE));
  } catch (error) {
    throw new UsageError(`The server could not start: ${(error as Error).message}`);
  }
  const url = `http://127.0.0.1:${port}`;
  const app = createApp({
    provider,
    store,
    agentToken,
    baseUrl: url,
    webRoot: fileURLToPath(new URL('../../web/dist', import.meta.url)),
  });
  const server = createAdaptorServer({ fetch: app.fetch });

  return new Promise((resolve) => {
    server.on('error', (error: NodeJS.ErrnoException) => {
      store.close();
      if (error.code === 'EADDRINUSE') {
        console.error(
          `Port ${port} on 127.0.0.1 is already in use. Free the port, or start doc-review-server --port <n> with another port.`,
        );
      } else {
        console.error(`The server could not listen on ${url}: ${error.message}`);
      }
      resolve(1);
    });

    server.listen(port, '127.0.0.1', () => {
      writeServerInfo(dataDir, { url, pid: process.pid });
      console.log(
        `doc-review-server ${VERSION} listening on ${url}, provider ${provider.name}, data directory ${dataDir}`,
      );
    });

    const shutDown = () => {
      removeServerInfo(dataDir, process.pid);
      server.close(() => {
        store.close();
        console.log('doc-review-server stopped');
        resolve(0);
      });
      if ('closeAllConnections' in server) server.closeAllConnections();
    };
    process.once('SIGINT', shutDown);
    process.once('SIGTERM', shutDown);
  });
}

/**
 * Stop the server that `server.json` records. The process gets a signal only
 * while a doc-review server answers at the recorded address, so a record that
 * a crash left behind never stops an unrelated process that reused the id.
 */
async function stop(dataDir: string): Promise<number> {
  const info = readServerInfo(dataDir);
  if (!info || !(await answers(info.url))) {
    console.log('No doc-review server is running.');
    return 0;
  }
  try {
    process.kill(info.pid, 'SIGTERM');
  } catch (error) {
    throw new UsageError(
      `Could not stop the server at ${info.url}, process ${info.pid}: ${(error as Error).message}`,
    );
  }
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (!(await answers(info.url))) {
      console.log(`Stopped the doc-review server at ${info.url}.`);
      return 0;
    }
    await new Promise((wait) => setTimeout(wait, 100));
  }
  throw new UsageError(`The server at ${info.url}, process ${info.pid}, is still running.`);
}

/** Whether a doc-review server answers at `url`. */
async function answers(url: string): Promise<boolean> {
  try {
    const response = await fetch(`${url}/api/version`, { signal: AbortSignal.timeout(2000) });
    const body = (await response.json()) as { version?: unknown };
    return response.ok && typeof body.version === 'string';
  } catch {
    return false;
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    if (
      error instanceof UsageError ||
      (error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS')
    ) {
      console.error((error as Error).message);
    } else {
      console.error(error);
    }
    process.exitCode = 1;
  },
);
