import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import {
  CLIENT_HEADER,
  compareVersions,
  isVersion,
  formatFor,
  isImageType,
  type ImageType,
  MAX_NONCE_LENGTH,
  NONCE_HEADER,
  UPDATE_INSTRUCTION,
  VERSION,
} from '@doc-review/core';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { AnchorHint, Selection } from '@doc-review/core';
import { AgentStatus } from './agent-status';
import { Anchoring, type AnchorRecord } from './anchors';
import { fetchSiteCheck, hostCheck, jsonBodyCheck } from './checks';
import {
  CommentError,
  Comments,
  type Actor,
  type CommentRecord,
  type NewReply,
  type NewRootComment,
} from './comments';
import { addEventRoutes, EventHub } from './event-routes';
import { liveEventView, threadsAwaitingAgent } from './events';
import { randomId } from './ids';
import { ImageError, uploadImage } from './images';
import { problem, type InvalidParam } from './problem';
import type { SignInProvider } from './provider';
import type { User } from './user';
import { publish, PublishError, type PublishFile, type PublishRequest } from './publish';
import { closeReview, markReviewed, requestPublish, ReviewError } from './reviews';
import type { Store } from './store';

/** The oldest `doc-review` tool this server supports. */
export const MIN_CLIENT_VERSION = '0.1.0';

/** The longest title a review may have, in characters. */
export const MAX_TITLE_LENGTH = 200;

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
  /** How often the event stream sends a keepalive comment. Tests shorten it. */
  keepaliveMs?: number;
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

  /** Who sends the request, or null when neither the token nor the provider names anyone. */
  function actor(c: Context): Actor | null {
    const asAgent = agent(c);
    if (asAgent) return { user: asAgent, kind: 'agent' };
    const user = provider.identify(c.req.raw);
    return user && { user, kind: 'human' };
  }

  function reviewUrl(reviewId: string): string {
    return `${options.baseUrl}/r/${reviewId}`;
  }

  const now = options.now ?? (() => new Date());
  const anchoring = new Anchoring(store, formatFor);
  const comments = new Comments({ store, anchoring, now, newId: () => randomId('c') });
  const hub = new EventHub();
  store.onEventsCommitted((reviewIds) => {
    for (const id of reviewIds) hub.logged(id);
  });
  const agentStatus = new AgentStatus({
    now,
    onChange: (reviewId, status) =>
      hub.live(reviewId, liveEventView(reviewId, 'agent.status', { ...status })),
    onReceived: (reviewId, upTo) =>
      hub.live(reviewId, liveEventView(reviewId, 'agent.received', { upTo })),
  });

  /**
   * Count the request as the agent's while it runs, when it carries the
   * agent token and names a review, so the page shows the agent as watching.
   * Returns the function to call when the request ends.
   */
  function agentRequest(c: Context, reviewId: string | undefined): () => void {
    if (!reviewId || !agent(c)) return () => {};
    return agentStatus.startRequest(reviewId);
  }

  /** The review that holds the comment, when the comment exists. */
  function reviewOfComment(commentId: string): string | undefined {
    return store.getComment(commentId)?.reviewId;
  }

  /** Read a JSON body, or answer 400 when it isn't JSON. */
  async function jsonBody(c: Context): Promise<{ body: unknown } | { error: Response }> {
    try {
      return { body: await c.req.json() };
    } catch {
      return { error: problem(c, 400, 'Invalid JSON', 'The request body is not valid JSON.') };
    }
  }

  /** Run a comment change, and turn a refusal into its status. */
  async function commentChange(
    c: Context,
    change: (who: Actor) => Response | Promise<Response>,
  ): Promise<Response> {
    const who = actor(c);
    if (!who) return problem(c, 401, 'Sign-in required', 'The request names no user.');
    try {
      return await change(who);
    } catch (error) {
      if (!(error instanceof CommentError)) throw error;
      return commentProblem(c, error);
    }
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
          formatFor,
          now,
          newId: randomId,
          sha256: (text) => createHash('sha256').update(text).digest('hex'),
          anchoring,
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
      if (error.kind === 'unknown-comment') {
        return problem(c, 400, 'Invalid request', error.message, [
          { name: `anchors.${error.commentId}`, reason: 'Names no thread of the review.' },
        ]);
      }
      if (error.kind === 'unknown-image') {
        return problem(c, 400, 'Invalid request', error.message, [
          {
            name: `files[${error.fileIndex}].images.${error.imagePath}`,
            reason: 'Names no uploaded image.',
          },
        ]);
      }
      return problem(c, 413, 'Revision too large', error.message, [
        { name: `files[${error.fileIndex}].content`, reason: 'Is larger than 2 MB.' },
      ]);
    }
  });

  // Stores one image for a later publish to name. Only the agent uploads.
  app.post('/api/v1/images', async (c) => {
    if (!agent(c)) {
      c.header('WWW-Authenticate', 'Bearer');
      return problem(c, 401, 'Agent token required', 'Only the agent can upload images.');
    }
    const parsed = await jsonBody(c);
    if ('error' in parsed) return parsed.error;
    const { body } = parsed;
    const invalid: InvalidParam[] = [];
    if (!isObject(body)) {
      invalid.push({ name: 'body', reason: 'Must be a JSON object.' });
    } else {
      if (!isImageType(body.type)) {
        invalid.push({
          name: 'type',
          reason: 'Must be image/png, image/jpeg, image/gif, image/webp or image/svg+xml.',
        });
      }
      if (typeof body.content !== 'string') {
        invalid.push({ name: 'content', reason: 'Must be the image in base64.' });
      }
    }
    if (invalid.length > 0 || !isObject(body)) {
      return problem(c, 400, 'Invalid request', 'The request has invalid parameters.', invalid);
    }
    try {
      const { sha256, created } = uploadImage(
        { store, sha256: (content) => createHash('sha256').update(content).digest('hex') },
        body.type as ImageType,
        body.content as string,
      );
      return c.json({ sha256 }, created ? 201 : 200);
    } catch (error) {
      if (!(error instanceof ImageError)) throw error;
      if (error.kind === 'too-large') {
        return problem(c, 413, 'Image too large', error.message, [
          { name: 'content', reason: 'Is larger than 10 MB.' },
        ]);
      }
      return problem(c, 400, 'Invalid request', error.message, [
        error.kind === 'wrong-type'
          ? { name: 'type', reason: 'Does not match the content.' }
          : { name: 'content', reason: error.message },
      ]);
    }
  });

  // An image that a revision of the review names. Any reader of the review
  // may fetch it, and an image outside the review looks like one that does
  // not exist, so a reader learns nothing about other reviews.
  app.get('/api/v1/reviews/:id/images/:sha256', (c) => {
    if (!reader(c)) return problem(c, 401, 'Sign-in required', 'The request names no user.');
    const review = store.getReview(c.req.param('id'));
    if (!review) return reviewNotFound(c);
    const image = store.reviewImage(review.id, c.req.param('sha256'));
    if (!image) return problem(c, 404, 'Not found', 'No such image exists.');
    return c.body(image.content as Uint8Array<ArrayBuffer>, 200, {
      'Content-Type': image.mediaType,
      'X-Content-Type-Options': 'nosniff',
      // An SVG image opened at its own address runs no script and loads nothing.
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      // An address never changes its content, because the hash names it.
      'Cache-Control': 'private, max-age=31536000, immutable',
    });
  });

  app.get('/api/v1/reviews/:id', (c) => {
    const user = reader(c);
    if (!user) return problem(c, 401, 'Sign-in required', 'The request names no user.');
    const review = store.getReview(c.req.param('id'));
    if (!review) return reviewNotFound(c);
    const checkpoints = store.checkpointsOf(review.id, user.id);
    const updateRequestedAt = store.lastEventAt(review.id, 'publish.requested');
    return c.json({
      id: review.id,
      title: review.title,
      state: review.state,
      owner: { id: review.owner, name: store.userName(review.owner) ?? review.owner },
      createdAt: review.createdAt,
      url: reviewUrl(review.id),
      ...(updateRequestedAt !== undefined && { updateRequestedAt }),
      agent: agentStatus.status(review.id),
      documents: store.listDocuments(review.id).map((document) => ({
        id: document.id,
        repository: document.repository,
        path: document.path,
        revisions: document.revisions,
        ...(checkpoints.has(document.id) && { checkpoint: checkpoints.get(document.id) }),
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

  app.get('/api/v1/me', (c) => {
    const user = reader(c);
    if (!user) return problem(c, 401, 'Sign-in required', 'The request names no user.');
    return c.json({ id: user.id, name: user.name });
  });

  // Lists the caller's reviews that hold a document, newest first, so the
  // tool can take one of a review's files in place of its id. One document
  // sits in few reviews, so the list isn't paged.
  app.get('/api/v1/reviews', (c) => {
    const user = reader(c);
    if (!user) return problem(c, 401, 'Sign-in required', 'The request names no user.');
    const repository = c.req.query('repository');
    const path = c.req.query('path');
    const invalid: InvalidParam[] = [];
    if (repository === undefined || repository.trim() === '') {
      invalid.push({ name: 'repository', reason: 'Must be a repository name.' });
    }
    if (path === undefined || path.trim() === '') {
      invalid.push({ name: 'path', reason: 'Must be a path from the repository root.' });
    }
    if (invalid.length > 0) {
      return problem(c, 400, 'Invalid request', 'The request has invalid parameters.', invalid);
    }
    const reviews = store.reviewsHolding(user.id, { repository: repository!, path: path! });
    return c.json({
      reviews: reviews.map((review) => ({
        id: review.id,
        title: review.title,
        state: review.state,
        createdAt: review.createdAt,
        url: reviewUrl(review.id),
      })),
    });
  });

  // Every thread of the review with its anchors and replies. The page lays
  // out every thread at once, so the list isn't paged.
  app.get('/api/v1/reviews/:id/comments', (c) => {
    if (!reader(c)) return problem(c, 401, 'Sign-in required', 'The request names no user.');
    const review = store.getReview(c.req.param('id'));
    if (!review) return reviewNotFound(c);
    agentRequest(c, review.id)();
    const all = store.listComments(review.id);
    const anchors = store.anchorsOfReview(review.id);
    const latestSeqs = store.latestCommentEvents(review.id);
    const resolverKinds = store.resolverKinds(review.id);
    const awaiting = threadsAwaitingAgent(all, store.eventsAfter(review.id, 0));
    const names = new Map<string, string>();
    const name = (id: string) => {
      if (!names.has(id)) names.set(id, store.userName(id) ?? id);
      return names.get(id)!;
    };
    const view = (comment: CommentRecord) => ({
      id: comment.id,
      author: { id: comment.author, name: name(comment.author), kind: comment.authorKind },
      body: comment.body,
      sentToAgent: comment.sentToAgent,
      ...(comment.answersSeq !== null && { answersSeq: comment.answersSeq }),
      ...(comment.plannedChange && { plannedChange: true }),
      createdAt: comment.createdAt,
      updatedAt: comment.updatedAt,
      ...(latestSeqs.has(comment.id) && { latestSeq: latestSeqs.get(comment.id) }),
    });
    const replies = new Map<string, CommentRecord[]>();
    for (const comment of all) {
      if (comment.threadId === null) continue;
      replies.set(comment.threadId, [...(replies.get(comment.threadId) ?? []), comment]);
    }
    return c.json({
      threads: all
        .filter((comment) => comment.threadId === null)
        .map((root) => ({
          ...view(root),
          documentId: root.documentId,
          state: root.state,
          ...(root.resolvedBy !== null && {
            resolvedBy: {
              id: root.resolvedBy,
              name: name(root.resolvedBy),
              kind: resolverKinds.get(root.id) ?? 'human',
            },
          }),
          ...(awaiting.has(root.id) && { awaitingAgent: awaiting.get(root.id) }),
          anchors: (anchors.get(root.id) ?? []).map(anchorView),
          replies: (replies.get(root.id) ?? []).map(view),
        })),
    });
  });

  app.post('/api/v1/reviews/:id/comments', (c) =>
    commentChange(c, async (who) => {
      const parsed = await jsonBody(c);
      if ('error' in parsed) return parsed.error;
      const request = parseRootComment(parsed.body);
      if ('invalid' in request) {
        return problem(
          c,
          400,
          'Invalid request',
          'The request has invalid parameters.',
          request.invalid,
        );
      }
      const comment = comments.createRoot(who, c.req.param('id'), request.comment);
      return c.json({ id: comment.id }, 201);
    }),
  );

  app.post('/api/v1/comments/:id/replies', (c) =>
    commentChange(c, async (who) => {
      const done = agentRequest(c, reviewOfComment(c.req.param('id')));
      try {
        return await replyTo(c, who, c.req.param('id'));
      } finally {
        done();
      }
    }),
  );

  async function replyTo(c: Context, who: Actor, commentId: string): Promise<Response> {
    const parsed = await jsonBody(c);
    if ('error' in parsed) return parsed.error;
    const request = parseReply(parsed.body, who.kind);
    if ('invalid' in request) {
      return problem(
        c,
        400,
        'Invalid request',
        'The request has invalid parameters.',
        request.invalid,
      );
    }
    const reply = comments.reply(who, commentId, request.reply);
    return c.json({ id: reply.id, thread: reply.threadId }, 201);
  }

  app.patch('/api/v1/comments/:id', (c) =>
    commentChange(c, async (who) => {
      const parsed = await jsonBody(c);
      if ('error' in parsed) return parsed.error;
      const { body } = parsed;
      if (!isObject(body)) {
        return problem(c, 400, 'Invalid request', 'The request has invalid parameters.', [
          { name: 'body', reason: 'The request body must be a JSON object.' },
        ]);
      }
      const unknown = Object.keys(body).filter((key) => key !== 'body');
      if (typeof body.body !== 'string' || unknown.length > 0) {
        return problem(c, 400, 'Invalid request', 'The request has invalid parameters.', [
          ...(typeof body.body !== 'string'
            ? [{ name: 'body', reason: "Must be the comment's new text." }]
            : []),
          ...unknown.map((key) => ({ name: key, reason: 'Cannot be changed.' })),
        ]);
      }
      const comment = comments.edit(who, c.req.param('id'), body.body);
      return c.json({ id: comment.id, body: comment.body, updatedAt: comment.updatedAt });
    }),
  );

  app.delete('/api/v1/comments/:id', (c) =>
    commentChange(c, (who) => {
      comments.delete(who, c.req.param('id'));
      return c.body(null, 204);
    }),
  );

  app.post('/api/v1/comments/:id/resolve', (c) =>
    commentChange(c, (who) => {
      const done = agentRequest(c, reviewOfComment(c.req.param('id')));
      try {
        const root = comments.resolve(who, c.req.param('id'));
        return c.json({ thread: root.id, state: root.state });
      } finally {
        done();
      }
    }),
  );

  app.post('/api/v1/comments/:id/reopen', (c) =>
    commentChange(c, (who) => {
      const root = comments.reopen(who, c.req.param('id'));
      return c.json({ thread: root.id, state: root.state });
    }),
  );

  /** Run a change to a review, and turn a refusal into its status. */
  function reviewChange(c: Context, change: (who: Actor) => Response): Response {
    const who = actor(c);
    if (!who) return problem(c, 401, 'Sign-in required', 'The request names no user.');
    try {
      return change(who);
    } catch (error) {
      if (!(error instanceof ReviewError)) throw error;
      switch (error.kind) {
        case 'review-not-found':
        case 'document-not-found':
          return problem(c, 404, 'Not found', error.message);
        case 'forbidden':
          return problem(c, 403, 'Not allowed', error.message);
        case 'review-closed':
          return problem(c, 409, 'Review closed', error.message);
        case 'invalid':
          return problem(c, 400, 'Invalid request', error.message, [
            { name: error.param ?? 'body', reason: error.message },
          ]);
      }
    }
  }

  app.post('/api/v1/reviews/:id/close', (c) =>
    reviewChange(c, (who) => {
      const review = closeReview(store, who, c.req.param('id'), now());
      return c.json({ id: review.id, state: review.state });
    }),
  );

  app.post('/api/v1/reviews/:id/publish-requests', (c) =>
    reviewChange(c, (who) => {
      requestPublish(store, who, c.req.param('id'), now());
      return c.body(null, 202);
    }),
  );

  // Mark as reviewed: moves the reader's checkpoint on the document forward.
  app.post('/api/v1/reviews/:id/documents/:documentId/checkpoint', async (c) => {
    if (!actor(c)) return problem(c, 401, 'Sign-in required', 'The request names no user.');
    const parsed = await jsonBody(c);
    if ('error' in parsed) return parsed.error;
    const { body } = parsed;
    if (!isObject(body) || !isCount(body.revision, 1)) {
      return problem(c, 400, 'Invalid request', 'The request has invalid parameters.', [
        { name: 'revision', reason: 'Must be the number of the revision the reader reviewed.' },
      ]);
    }
    const revision = body.revision;
    return reviewChange(c, (who) => {
      const checkpoint = markReviewed(
        store,
        who,
        c.req.param('id'),
        c.req.param('documentId'),
        revision,
        now(),
      );
      return c.json({ documentId: c.req.param('documentId'), ...checkpoint });
    });
  });

  addEventRoutes(app, { store, hub, agentStatus, agent, reader, keepaliveMs: options.keepaliveMs });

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

function commentProblem(c: Context, error: CommentError): Response {
  switch (error.kind) {
    case 'review-not-found':
    case 'comment-not-found':
      return problem(c, 404, 'Not found', error.message);
    case 'comment-deleted':
      return problem(c, 410, 'Comment deleted', error.message);
    case 'review-closed':
      return problem(c, 409, 'Review closed', error.message);
    case 'replied':
      return problem(c, 409, 'Comment has replies', error.message);
    case 'forbidden':
      return problem(c, 403, 'Not allowed', error.message);
    case 'too-large':
      return problem(c, 413, 'Comment too large', error.message, [
        { name: error.param ?? 'body', reason: 'Is larger than 10 KB.' },
      ]);
    case 'invalid':
      return problem(c, 400, 'Invalid request', error.message, [
        { name: error.param ?? 'body', reason: error.message },
      ]);
  }
}

/** An anchor as the comments list gives it, with no field that has no value. */
function anchorView(record: AnchorRecord) {
  const { anchor, lines } = record;
  return {
    revision: record.revision,
    status: anchor.status,
    quote: anchor.quote,
    prefix: anchor.prefix,
    suffix: anchor.suffix,
    ...(anchor.range && { start: anchor.range.start, end: anchor.range.end }),
    ...(lines && { lines }),
    ...(anchor.diagramIndex !== null && { diagramIndex: anchor.diagramIndex }),
  };
}

/** The longest context the server takes on each side of a selection. */
const MAX_CONTEXT_LENGTH = 200;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCount(value: unknown, min: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min;
}

/** Check a new thread's body, and return the comment or the parameters it gets wrong. */
export function parseRootComment(
  body: unknown,
): { comment: NewRootComment } | { invalid: InvalidParam[] } {
  if (!isObject(body)) return { invalid: [{ name: 'body', reason: 'Must be a JSON object.' }] };
  const invalid: InvalidParam[] = [];
  const { documentId, revision, body: text, sentToAgent, anchor } = body;
  if (typeof documentId !== 'string' || documentId === '') {
    invalid.push({ name: 'documentId', reason: 'Must be a document id.' });
  }
  if (!isCount(revision, 1))
    invalid.push({ name: 'revision', reason: 'Must be a revision number.' });
  if (typeof text !== 'string') invalid.push({ name: 'body', reason: 'Must be the comment text.' });
  if (typeof sentToAgent !== 'boolean') {
    invalid.push({ name: 'sentToAgent', reason: 'Must be true or false.' });
  }
  let selection: Selection | undefined;
  if (!isObject(anchor)) {
    invalid.push({ name: 'anchor', reason: 'Must be an object with the selected text.' });
  } else {
    const { quote, prefix, suffix, offset, diagramIndex } = anchor;
    const before = invalid.length;
    if (typeof quote !== 'string' || quote.trim() === '') {
      invalid.push({ name: 'anchor.quote', reason: 'Must be the selected text.' });
    }
    for (const [name, value] of [
      ['prefix', prefix],
      ['suffix', suffix],
    ] as const) {
      if (typeof value !== 'string' || value.length > MAX_CONTEXT_LENGTH) {
        invalid.push({
          name: `anchor.${name}`,
          reason: `Must be text of at most ${MAX_CONTEXT_LENGTH} characters.`,
        });
      }
    }
    if (!isCount(offset, 0)) invalid.push({ name: 'anchor.offset', reason: 'Must be an offset.' });
    if (diagramIndex !== undefined && !isCount(diagramIndex, 0)) {
      invalid.push({ name: 'anchor.diagramIndex', reason: 'Must be a diagram index.' });
    }
    if (invalid.length === before) {
      selection = {
        quote: quote as string,
        prefix: prefix as string,
        suffix: suffix as string,
        offset: offset as number,
        ...(diagramIndex !== undefined && { diagramIndex: diagramIndex as number }),
      };
    }
  }
  if (invalid.length > 0 || !selection) return { invalid };
  return {
    comment: {
      documentId: documentId as string,
      revision: revision as number,
      body: text as string,
      sentToAgent: sentToAgent as boolean,
      selection,
    },
  };
}

/**
 * Check a reply's body, and return the reply or the parameters it gets
 * wrong. A person says whether the reply goes to the agent. The agent says
 * which event it answers.
 */
export function parseReply(
  body: unknown,
  kind: Actor['kind'],
): { reply: NewReply } | { invalid: InvalidParam[] } {
  if (!isObject(body)) return { invalid: [{ name: 'body', reason: 'Must be a JSON object.' }] };
  const invalid: InvalidParam[] = [];
  const { body: text, sentToAgent, seq, plannedChange } = body;
  if (typeof text !== 'string') invalid.push({ name: 'body', reason: 'Must be the reply text.' });
  if (kind === 'human' && typeof sentToAgent !== 'boolean') {
    invalid.push({ name: 'sentToAgent', reason: 'Must be true or false.' });
  }
  if (kind === 'agent' && sentToAgent !== undefined) {
    invalid.push({ name: 'sentToAgent', reason: "The agent's replies never go to the agent." });
  }
  if (seq !== undefined && !isCount(seq, 1)) {
    invalid.push({ name: 'seq', reason: 'Must be the sequence number of an event.' });
  }
  if (kind === 'human' && plannedChange !== undefined) {
    invalid.push({ name: 'plannedChange', reason: 'Only the agent plans changes.' });
  }
  if (kind === 'agent' && plannedChange !== undefined && typeof plannedChange !== 'boolean') {
    invalid.push({ name: 'plannedChange', reason: 'Must be true or false.' });
  }
  if (invalid.length > 0) return { invalid };
  return {
    reply: {
      body: text as string,
      sentToAgent: sentToAgent === true,
      ...(seq !== undefined && { seq: seq as number }),
      ...(plannedChange === true && { plannedChange: true }),
    },
  };
}

/** Check the publish body's `anchors`, and return the hints or the parameters it gets wrong. */
function parseHints(
  anchors: unknown,
): { hints: Map<string, AnchorHint> } | { invalid: InvalidParam[] } {
  if (!isObject(anchors)) {
    return { invalid: [{ name: 'anchors', reason: 'Must be an object keyed by comment id.' }] };
  }
  const invalid: InvalidParam[] = [];
  const hints = new Map<string, AnchorHint>();
  for (const [commentId, hint] of Object.entries(anchors)) {
    if (hint === 'removed') {
      hints.set(commentId, 'removed');
    } else if (
      isObject(hint) &&
      typeof hint.quote === 'string' &&
      hint.quote.trim() !== '' &&
      Object.keys(hint).length === 1
    ) {
      hints.set(commentId, { quote: hint.quote });
    } else {
      invalid.push({
        name: `anchors.${commentId}`,
        reason: 'Must be "removed" or {"quote": "<new text>"}.',
      });
    }
  }
  return invalid.length > 0 ? { invalid } : { hints };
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
  const { review, new: newReview, title, note, files, anchors } = body as Record<string, unknown>;
  let hints: Map<string, AnchorHint> | undefined;
  if (anchors !== undefined) {
    const parsed = parseHints(anchors);
    if ('invalid' in parsed) invalid.push(...parsed.invalid);
    else hints = parsed.hints;
  }
  if (review !== undefined && (typeof review !== 'string' || review === '')) {
    invalid.push({ name: 'review', reason: 'Must be a review id.' });
  }
  if (newReview !== undefined && typeof newReview !== 'boolean') {
    invalid.push({ name: 'new', reason: 'Must be true or false.' });
  }
  if (review !== undefined && newReview === true) {
    invalid.push({ name: 'new', reason: 'Cannot be true when review is given.' });
  }
  if (
    title !== undefined &&
    (typeof title !== 'string' || title.trim() === '' || title.length > MAX_TITLE_LENGTH)
  ) {
    invalid.push({
      name: 'title',
      reason: `Must be text that is not blank, of at most ${MAX_TITLE_LENGTH} characters.`,
    });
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
      const { repository, path, content, images } = file as Record<string, unknown>;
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
      const imageMap = parseImageMap(images, `${at}.images`);
      if ('invalid' in imageMap) {
        invalid.push(...imageMap.invalid);
        valid = false;
      }
      if (!valid || 'invalid' in imageMap) return;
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
        images: imageMap.images,
      });
    });
  }
  if (invalid.length > 0) return { invalid };
  return {
    request: {
      ...(review !== undefined && { reviewId: review as string }),
      newReview: newReview === true,
      ...(title !== undefined && { title: title as string }),
      ...(note !== undefined && { note: note as string }),
      files: parsedFiles,
      ...(hints && { anchors: hints }),
    },
  };
}

/**
 * Check a publish file's `images`, which maps each image path to an image's
 * `sha256`, and return the map or the parameters it gets wrong. `at` names
 * the field in the request. A file without `images` names no image.
 */
function parseImageMap(
  images: unknown,
  at: string,
): { images: Map<string, string> } | { invalid: InvalidParam[] } {
  if (images === undefined) return { images: new Map() };
  if (!isObject(images)) {
    return {
      invalid: [{ name: at, reason: 'Must be an object that maps each image path to its sha256.' }],
    };
  }
  const invalid: InvalidParam[] = [];
  const map = new Map<string, string>();
  for (const [path, sha256] of Object.entries(images)) {
    if (path === '' || typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
      invalid.push({
        name: `${at}.${path}`,
        reason: 'Must be the lowercase hex sha256 of an uploaded image.',
      });
    } else {
      map.set(path, sha256);
    }
  }
  return invalid.length > 0 ? { invalid } : { images: map };
}

/** Whether `path` is a path from a repository's root, such as `docs/plan.md`. */
function isDocumentPath(path: string): boolean {
  if (path === '' || path.startsWith('/') || path.includes('\\')) return false;
  return path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}
