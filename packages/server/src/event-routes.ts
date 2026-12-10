import type { Context, Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { AgentStatus } from './agent-status';
import { commentEventPayload } from './comments';
import {
  agentActsOn,
  eventView,
  liveEventView,
  mergeEvents,
  outstandingWork,
  threadsSentToAgent,
  type EventRecord,
  type EventView,
  withoutUndoneCloses,
} from './events';
import { problem, type InvalidParam } from './problem';
import type { Store } from './store';
import type { User } from './user';

/** How often the event stream sends a keepalive comment, because proxies close idle connections. */
export const KEEPALIVE_MS = 20_000;

/**
 * The longest a `wait` request may wait, in seconds. Node's `fetch` gives up
 * on an answer whose headers take 300 seconds, so the tool waits longer by
 * repeating the request.
 */
export const MAX_WAIT_SECONDS = 240;

interface Listener {
  /** New events reached the review's log. */
  logged(): void;
  /** A live-only event, such as `agent.status`. */
  live(event: EventView): void;
}

/** Tells the open streams and waits of each review about its new events. */
export class EventHub {
  private readonly listeners = new Map<string, Set<Listener>>();

  subscribe(reviewId: string, listener: Listener): () => void {
    let set = this.listeners.get(reviewId);
    if (!set) {
      set = new Set();
      this.listeners.set(reviewId, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(reviewId);
    };
  }

  logged(reviewId: string): void {
    for (const listener of [...(this.listeners.get(reviewId) ?? [])]) listener.logged();
  }

  live(reviewId: string, event: EventView): void {
    for (const listener of [...(this.listeners.get(reviewId) ?? [])]) listener.live(event);
  }
}

export interface EventRouteOptions {
  store: Store;
  hub: EventHub;
  agentStatus: AgentStatus;
  /** The author, when the request carries the agent token, or null. */
  agent(c: Context): User | null;
  /** The user behind the request, or null when nobody signed in. */
  reader(c: Context): User | null;
  keepaliveMs?: number;
}

/** The events waiting for a reader, and the newest sequence number they looked at. */
interface Feed {
  events: EventRecord[];
  examined: number;
}

/**
 * Add the event stream and the wait endpoint, as the design's Live updates
 * and agent workflow describe them. A request with the agent token gets only
 * the events the agent acts on, and no live-only event. The design also sends
 * the agent the live-only `review.deleted`, which arrives with deletion in
 * milestone 3.
 */
export function addEventRoutes(app: Hono, options: EventRouteOptions): void {
  const { store, hub, agentStatus } = options;
  const keepaliveMs = options.keepaliveMs ?? KEEPALIVE_MS;

  /**
   * The events after `after`, for the agent or for a browser. With
   * `outstanding`, the agent's events also hold the work still outstanding
   * on an open review, whatever `after` says.
   */
  function feed(reviewId: string, after: number, forAgent: boolean, outstanding: boolean): Feed {
    let logged = store.eventsAfter(reviewId, after);
    if (!forAgent) return { events: logged, examined: logged.at(-1)?.seq ?? after };
    const open = store.getReview(reviewId)?.state === 'open';
    // The agent's feed stops at the close of a closed review, and its cursor
    // with it. A resolve on the closed review then reaches the agent once a
    // publish reopens the review.
    if (!open) {
      const closedAt = store.lastSeqOf(reviewId, 'review.closed');
      logged = logged.filter((event) => event.seq <= closedAt);
    }
    const examined = logged.at(-1)?.seq ?? after;
    const comments = store.listComments(reviewId);
    const sent = threadsSentToAgent(comments);
    const acted = withoutUndoneCloses(logged).filter((event) => agentActsOn(event, sent));
    if (!outstanding || !open) {
      return { events: acted, examined };
    }
    const work = outstandingWork({
      comments,
      events: store.eventsAfter(reviewId, 0),
      currentPayload: (comment) => {
        const root = comment.threadId ?? comment.id;
        const document = store.getDocument(reviewId, comment.documentId)!;
        return commentEventPayload(store, document, comment, store.anchorsOf(root).at(-1)!);
      },
    });
    return { events: mergeEvents(work, acted), examined };
  }

  app.get('/api/v1/reviews/:id/events', (c) => {
    if (!options.reader(c))
      return problem(c, 401, 'Sign-in required', 'The request names no user.');
    const review = store.getReview(c.req.param('id'));
    if (!review) return problem(c, 404, 'Not found', 'No such review exists.');
    const forAgent = options.agent(c) !== null;
    const invalid: InvalidParam[] = [];
    const lastEventId = parseCount(c.req.header('last-event-id'), 'Last-Event-ID', invalid);
    const outstanding = parseFlag(c.req.query('outstanding'), 'outstanding', invalid);
    if (invalid.length > 0) {
      return problem(c, 400, 'Invalid request', 'The request has invalid parameters.', invalid);
    }
    const startedAt = lastEventId ?? store.lastSeq(review.id);
    const first = feed(review.id, startedAt, forAgent, outstanding);
    // A closed review sends the agent nothing new, so its watch ends.
    const closed = review.state === 'closed';
    if (forAgent && closed && first.events.length === 0) return reviewClosed(c);

    return streamSSE(c, async (stream) => {
      let cursor = first.examined;
      let chain = Promise.resolve();
      let ended = false;
      let finish!: () => void;
      const finished = new Promise<void>((resolve) => (finish = resolve));
      const queue = (work: () => Promise<unknown>) => {
        chain = chain.then(async () => {
          if (!ended) await work();
        });
      };
      const send = async (view: EventView) => {
        await stream.writeSSE({
          data: JSON.stringify(view),
          ...(view.seq !== undefined && { id: String(view.seq) }),
        });
      };
      const sendAll = async (events: EventRecord[]) => {
        for (const event of events) {
          await send(eventView(event));
          if (forAgent && (event.type === 'review.closed' || event.type === 'review.deleted')) {
            end();
            return;
          }
        }
      };

      const unsubscribe = hub.subscribe(review.id, {
        logged: () =>
          queue(async () => {
            const next = feed(review.id, cursor, forAgent, false);
            cursor = next.examined;
            await sendAll(next.events);
            if (forAgent) agentStatus.markReceived(review.id, cursor);
          }),
        live: (view) => {
          if (!forAgent) queue(() => send(view));
        },
      });
      const closeStream = forAgent ? agentStatus.openStream(review.id) : undefined;
      const keepalive = setInterval(
        () => queue(() => stream.write(': keepalive\n\n')),
        keepaliveMs,
      );
      const end = () => {
        if (ended) return;
        ended = true;
        clearInterval(keepalive);
        unsubscribe();
        closeStream?.();
        finish();
      };
      stream.onAbort(end);

      // A browser learns the agent's status and how far the agent has read
      // first, then the events it missed.
      if (!forAgent) {
        queue(async () => {
          await send(
            liveEventView(review.id, 'agent.status', { ...agentStatus.status(review.id) }),
          );
          await send(
            liveEventView(review.id, 'agent.received', { upTo: agentStatus.received(review.id) }),
          );
        });
      }
      // A message with an id and no data sets the reader's last event id
      // without an event, so a reader that reconnects before any event
      // arrives still resumes where its stream started.
      queue(() => stream.write(`id: ${startedAt}\n\n`));
      queue(async () => {
        await sendAll(first.events);
        if (forAgent) agentStatus.markReceived(review.id, cursor);
        if (forAgent && closed) end();
      });
      await finished;
    });
  });

  app.get('/api/v1/reviews/:id/wait', async (c) => {
    if (!options.agent(c)) {
      c.header('WWW-Authenticate', 'Bearer');
      return problem(c, 401, 'Agent token required', 'Only the agent waits for events.');
    }
    const review = store.getReview(c.req.param('id'));
    if (!review) return problem(c, 404, 'Not found', 'No such review exists.');
    const invalid: InvalidParam[] = [];
    const after = parseCount(c.req.query('after'), 'after', invalid);
    const timeout = parseCount(c.req.query('timeout'), 'timeout', invalid, MAX_WAIT_SECONDS);
    const outstanding = parseFlag(c.req.query('outstanding'), 'outstanding', invalid);
    if (invalid.length > 0) {
      return problem(c, 400, 'Invalid request', 'The request has invalid parameters.', invalid);
    }
    const done = agentStatus.startRequest(review.id);
    try {
      const start = after ?? store.lastSeq(review.id);
      let result = feed(review.id, start, true, outstanding);
      if (result.events.length === 0) {
        if (review.state === 'closed') return reviewClosed(c);
        result = await nextEvents(review.id, start, (timeout ?? MAX_WAIT_SECONDS) * 1000, c);
      }
      agentStatus.markReceived(review.id, result.examined);
      return c.json({ events: result.events.map(eventView), lastSeq: result.examined });
    } finally {
      done();
    }
  });

  /**
   * The first events for the agent after `after`, or none once `timeoutMs`
   * passes or the caller leaves, with the newest sequence number looked at.
   */
  function nextEvents(
    reviewId: string,
    after: number,
    timeoutMs: number,
    c: Context,
  ): Promise<Feed> {
    return new Promise((resolve) => {
      let cursor = after;
      const finish = (events: EventRecord[]) => {
        clearTimeout(timer);
        unsubscribe();
        c.req.raw.signal.removeEventListener('abort', leave);
        resolve({ events, examined: cursor });
      };
      const leave = () => finish([]);
      const timer = setTimeout(leave, timeoutMs);
      const unsubscribe = hub.subscribe(reviewId, {
        logged: () => {
          const next = feed(reviewId, cursor, true, false);
          cursor = next.examined;
          if (next.events.length > 0) finish(next.events);
        },
        live: () => {},
      });
      c.req.raw.signal.addEventListener('abort', leave);
    });
  }
}

function reviewClosed(c: Context): Response {
  return problem(
    c,
    409,
    'Review closed',
    'The review is closed, so the agent has nothing to watch. A publish to it reopens it.',
  );
}

/** A whole number from `min` up to `max`, or undefined when the value is missing. */
function parseCount(
  value: string | undefined,
  name: string,
  invalid: InvalidParam[],
  max = Number.MAX_SAFE_INTEGER,
): number | undefined {
  if (value === undefined) return undefined;
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number > max) {
    invalid.push({
      name,
      reason:
        max === Number.MAX_SAFE_INTEGER
          ? 'Must be a whole number.'
          : `Must be a whole number from 0 to ${max}.`,
    });
    return undefined;
  }
  return number;
}

function parseFlag(value: string | undefined, name: string, invalid: InvalidParam[]): boolean {
  if (value === undefined || value === 'false') return false;
  if (value === 'true') return true;
  invalid.push({ name, reason: 'Must be true or false.' });
  return false;
}
