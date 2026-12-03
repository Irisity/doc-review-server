import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import {
  CLIENT_HEADER,
  compareVersions,
  isVersion,
  markdownFormat,
  MAX_NONCE_LENGTH,
  NONCE_HEADER,
  UPDATE_INSTRUCTION,
  VERSION,
} from '@doc-review/core';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { fetchSiteCheck, hostCheck, jsonBodyCheck } from './checks';
import { randomId } from './ids';
import { problem, type InvalidParam } from './problem';
import type { SignInProvider } from './provider';
import type { User } from './user';
import { publish, PublishError, type PublishFile, type PublishRequest } from './publish';
import type { Store } from './store';

/** The oldest `doc-review` tool this server supports. */
export const MIN_CLIENT_VERSION = '0.1.0';

/** The largest request body the server reads, across all files of one publish. */
export const MAX_BODY_BYTES = 32 * 1024 * 1024;

export interface AppOptions {
  provider: SignInProvider;
  store: Store;
  /** The agent token. A request that carries it acts as the provider's author. */
  agentToken: string;
  /** The address that links to reviews start with, such as `http://127.0.0.1:6380`. */
  baseUrl: string;
  /** The folder holding the built web client. Without one, review pages answer 503. */
  webRoot?: string;
  /** Overrides `MIN_CLIENT_VERSION`, so tests can turn the running tool away. */
  minClientVersion?: string;
  /** Receives one line per request and one per error. Defaults to standard output. */
  log?: (line: string) => void;
  now?: () => Date;
}

/**
 * Build the server from a sign-in provider and a store. The command line maps
 * each `--provider` name to a provider, and tests pass a fake one.
 */
export function createApp(options: AppOptions): Hono {
  const { provider, store } = options;
  const log = options.log ?? ((line: string) => console.log(line));
  const minClientVersion = options.minClientVersion ?? MIN_CLIENT_VERSION;
  const tokenDigest = digest(options.agentToken);
  const app = new Hono();

  app.use('*', async (c, next) => {
    const started = performance.now();
    await next();
    const client = c.req.header(CLIENT_HEADER);
    const took = Math.round(performance.now() - started);
    log(
      `${c.req.method} ${c.req.path} ${c.res.status} ${took}ms${client ? ` client=${client}` : ''}`,
    );
  });

  app.onError((error, c) => {
    log(`Error handling ${c.req.method} ${c.req.path}: ${error.stack ?? String(error)}`);
    return problem(c, 500, 'Internal error', 'The server failed to handle the request.');
  });

  app.use('*', hostCheck());
  app.use('/api/*', fetchSiteCheck());
  app.use('*', jsonBodyCheck());
  app.use(
    '*',
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) =>
        problem(
          c,
          413,
          'Request too large',
          `A request may hold at most ${MAX_BODY_BYTES / 1024 / 1024} MB.`,
        ),
    }),
  );

  // Outside the versioned paths, so every version of the tool can reach it.
  app.get('/api/version', (c) => {
    const answer = { version: VERSION, clientVersions: { min: minClientVersion } };
    // The tool checks the proof before it sends this server the agent token.
    const nonce = c.req.header(NONCE_HEADER);
    if (nonce === undefined || nonce === '' || nonce.length > MAX_NONCE_LENGTH) {
      return c.json(answer);
    }
    const tokenProof = createHmac('sha256', options.agentToken).update(nonce).digest('hex');
    return c.json({ ...answer, tokenProof });
  });

  app.use('/api/v1/*', async (c, next) => {
    const client = c.req.header(CLIENT_HEADER);
    if (client !== undefined) {
      if (!isVersion(client)) {
        return problem(
          c,
          400,
          'Invalid client version',
          `${CLIENT_HEADER} must be a version such as 0.1.0.`,
          [{ name: CLIENT_HEADER, reason: 'Must be three dot-separated numbers.' }],
        );
      }
      if (compareVersions(client, minClientVersion) < 0) {
        return problem(
          c,
          426,
          'Tool too old',
          `This server supports doc-review ${minClientVersion} and newer, and the tool is ${client}. ${UPDATE_INSTRUCTION}`,
        );
      }
    }
    await next();
  });

  /** The author, when the request carries the agent token, or null. */
  function agent(c: Context): User | null {
    const header = c.req.header('authorization') ?? '';
    const match = /^Bearer (\S+)$/.exec(header);
    if (!match) return null;
    return timingSafeEqual(digest(match[1]), tokenDigest) ? provider.author : null;
  }

  /** The user behind the request, or null when the provider rejects it. */
  function reader(c: Context): User | null {
    return agent(c) ?? provider.identify(c.req.raw);
  }

  function reviewUrl(reviewId: string): string {
    return `${options.baseUrl}/r/${reviewId}`;
  }

  app.post('/api/v1/publish', async (c) => {
    const user = agent(c);
    if (!user) {
      c.header('WWW-Authenticate', 'Bearer');
      return problem(c, 401, 'Agent token required', 'Only the agent can publish revisions.');
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return problem(c, 400, 'Invalid JSON', 'The request body is not valid JSON.');
    }
    const parsed = parsePublishRequest(body);
    if ('invalid' in parsed) {
      return problem(
        c,
        400,
        'Invalid request',
        'The request has invalid parameters.',
        parsed.invalid,
      );
    }
    try {
      const result = publish(
        {
          store,
          format: markdownFormat,
          now: options.now ?? (() => new Date()),
          newId: randomId,
          sha256: (text) => createHash('sha256').update(text).digest('hex'),
        },
        user,
        parsed.request,
      );
      return c.json({
        review: {
          id: result.review.id,
          title: result.review.title,
          state: result.review.state,
          url: reviewUrl(result.review.id),
          created: result.created,
          reopened: result.reopened,
        },
        files: result.files.map((file) => ({
          repository: file.repository,
          path: file.path,
          documentId: file.documentId,
          revision: file.revision,
          skipped: file.skipped,
        })),
      });
    } catch (error) {
      if (!(error instanceof PublishError)) throw error;
      if (error.kind === 'review-not-found') {
        return problem(c, 400, 'Invalid request', error.message, [
          { name: 'review', reason: 'Names no review of yours.' },
        ]);
      }
      return problem(c, 413, 'Revision too large', error.message, [
        { name: `files[${error.fileIndex}].content`, reason: 'Is larger than 2 MB.' },
      ]);
    }
  });

  app.get('/api/v1/reviews/:id', (c) => {
    if (!reader(c)) return problem(c, 401, 'Sign-in required', 'The request names no user.');
    const review = store.getReview(c.req.param('id'));
    if (!review) return reviewNotFound(c);
    return c.json({
      id: review.id,
      title: review.title,
      state: review.state,
      createdAt: review.createdAt,
      url: reviewUrl(review.id),
      documents: store.listDocuments(review.id).map((document) => ({
        id: document.id,
        repository: document.repository,
        path: document.path,
        revisions: document.revisions,
      })),
    });
  });

  app.get('/api/v1/reviews/:id/documents/:documentId/revisions/:number', (c) => {
    if (!reader(c)) return problem(c, 401, 'Sign-in required', 'The request names no user.');
    const review = store.getReview(c.req.param('id'));
    const document = review && store.getDocument(review.id, c.req.param('documentId'));
    const number = Number(c.req.param('number'));
    const revision =
      document && Number.isSafeInteger(number) && number > 0
        ? store.getRevision(document.id, number)
        : undefined;
    if (!revision) {
      return problem(c, 404, 'Not found', 'No such revision exists.');
    }
    return c.json(revision);
  });

  app.all('/api/*', (c) => problem(c, 404, 'Not found', 'No such endpoint exists.'));

  const webRoot = options.webRoot;
  if (webRoot && existsSync(join(webRoot, 'index.html'))) {
    app.use('/assets/*', serveStatic({ root: webRoot }));
    app.get('/r/:id', serveStatic({ root: webRoot, path: 'index.html' }));
  } else {
    app.get('/r/:id', (c) =>
      c.text('The web client is not built. Run npm run build in the doc-review-server clone.', 503),
    );
  }

  return app;
}

function reviewNotFound(c: Context): Response {
  return problem(c, 404, 'Not found', 'No such review exists.');
}

function digest(text: string): Buffer {
  return createHash('sha256').update(text).digest();
}

/**
 * Check a publish request body's shape, and return the request or the
 * parameters it gets wrong.
 */
export function parsePublishRequest(
  body: unknown,
): { request: PublishRequest } | { invalid: InvalidParam[] } {
  const invalid: InvalidParam[] = [];
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { invalid: [{ name: 'body', reason: 'Must be a JSON object.' }] };
  }
  const { review, new: newReview, note, files } = body as Record<string, unknown>;
  if (review !== undefined && (typeof review !== 'string' || review === '')) {
    invalid.push({ name: 'review', reason: 'Must be a review id.' });
  }
  if (newReview !== undefined && typeof newReview !== 'boolean') {
    invalid.push({ name: 'new', reason: 'Must be true or false.' });
  }
  if (review !== undefined && newReview === true) {
    invalid.push({ name: 'new', reason: 'Cannot be true when review is given.' });
  }
  if (note !== undefined && (typeof note !== 'string' || note.trim() === '')) {
    invalid.push({ name: 'note', reason: 'Must be text that is not blank.' });
  }
  const parsedFiles: PublishFile[] = [];
  if (!Array.isArray(files) || files.length === 0) {
    invalid.push({ name: 'files', reason: 'Must be a list of at least one file.' });
  } else {
    const seen = new Set<string>();
    files.forEach((file: unknown, index) => {
      const at = `files[${index}]`;
      if (typeof file !== 'object' || file === null) {
        invalid.push({ name: at, reason: 'Must be an object.' });
        return;
      }
      const { repository, path, content } = file as Record<string, unknown>;
      let valid = true;
      if (typeof repository !== 'string' || repository.trim() === '') {
        invalid.push({ name: `${at}.repository`, reason: 'Must be a repository name.' });
        valid = false;
      }
      if (typeof path !== 'string' || !isDocumentPath(path)) {
        invalid.push({
          name: `${at}.path`,
          reason: 'Must be a relative path with / separators and no . or .. segments.',
        });
        valid = false;
      }
      if (typeof content !== 'string') {
        invalid.push({ name: `${at}.content`, reason: 'Must be text.' });
        valid = false;
      }
      if (!valid) return;
      const key = JSON.stringify([repository, path]);
      if (seen.has(key)) {
        invalid.push({
          name: `${at}.path`,
          reason: 'Names a document that an earlier file names.',
        });
        return;
      }
      seen.add(key);
      parsedFiles.push({
        repository: repository as string,
        path: path as string,
        content: content as string,
      });
    });
  }
  if (invalid.length > 0) return { invalid };
  return {
    request: {
      ...(review !== undefined && { reviewId: review as string }),
      newReview: newReview === true,
      ...(note !== undefined && { note: note as string }),
      files: parsedFiles,
    },
  };
}

/** Whether `path` is a path from a repository's root, such as `docs/plan.md`. */
function isDocumentPath(path: string): boolean {
  if (path === '' || path.startsWith('/') || path.includes('\\')) return false;
  return path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}
