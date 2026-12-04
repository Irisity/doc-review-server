// The server that the end-to-end tests run. It is doc-review-server with a
// fake sign-in provider: a browser request names its user in the
// X-Test-User header, which each test's browser context sets, so two
// browsers act as two reviewers. The author is the user named "author".
//
// Usage: node fake-server.mjs <data directory> <port>
import { createAdaptorServer } from '@hono/node-server';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../packages/server/src/app';
import {
  AGENT_TOKEN_FILE,
  DATABASE_FILE,
  prepareDataDir,
  readOrCreateSecret,
  removeServerInfo,
  writeServerInfo,
} from '../packages/server/src/data-dir';
import type { SignInProvider } from '../packages/server/src/provider';
import { Store } from '../packages/server/src/store';

const [dataDir, portArgument] = process.argv.slice(2);
const port = Number(portArgument);
if (!dataDir || !Number.isSafeInteger(port)) {
  console.error('Usage: node fake-server.mjs <data directory> <port>');
  process.exit(2);
}

const provider: SignInProvider = {
  name: 'fake',
  author: { id: 'fake:author', name: 'author' },
  identify: (request) => {
    const name = request.headers.get('x-test-user');
    return name ? { id: `fake:${name}`, name } : null;
  },
};

prepareDataDir(dataDir);
const store = new Store(join(dataDir, DATABASE_FILE));
const url = `http://127.0.0.1:${port}`;
const app = createApp({
  provider,
  store,
  agentToken: readOrCreateSecret(join(dataDir, AGENT_TOKEN_FILE)),
  baseUrl: url,
  webRoot: fileURLToPath(new URL('../../packages/web/dist', import.meta.url)),
  log: () => {},
});
const server = createAdaptorServer({ fetch: app.fetch });
server.listen(port, '127.0.0.1', () => {
  // The tool finds the server through server.json, as it finds a real one.
  writeServerInfo(dataDir, { url, pid: process.pid });
  console.log(`listening on ${url}`);
});
process.once('SIGTERM', () => {
  removeServerInfo(dataDir, process.pid);
  server.close(() => store.close());
  if ('closeAllConnections' in server) server.closeAllConnections();
});
