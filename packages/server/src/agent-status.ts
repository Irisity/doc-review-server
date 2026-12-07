/** How long a finished `wait`, `reply`, `comments` or `resolve` request keeps the agent watching. */
export const ACTIVITY_GRACE_MS = 10 * 60 * 1000;

/** Whether the agent watches a review, and since when, as `agent.status` events give it. */
export interface AgentStatusView {
  watching: boolean;
  /** When the status last changed, as an ISO 8601 time. */
  since: string;
}

interface ReviewWatch {
  /** Open `watch` connections. */
  streams: number;
  /** The newest sequence number the agent has read, through `watch` or `wait`. */
  received: number;
  /** Agent requests that run now. */
  running: number;
  /** Until when, in milliseconds since the epoch, a finished request keeps the agent watching. */
  graceUntil: number;
  watching: boolean;
  since: Date;
  timer?: ReturnType<typeof setTimeout>;
}

/**
 * Tracks whether the agent watches each review, as the design's Live updates
 * section decides it from the agent's own requests:
 *
 * - An open `watch` connection counts while it stays open.
 * - A `wait`, `reply`, `comments` or `resolve` request counts while it runs,
 *   and for `ACTIVITY_GRACE_MS` after it ends.
 *
 * Status lives in memory only. Every review starts as not watching, since
 * the tracker was made, which is when the server started.
 */
export class AgentStatus {
  private readonly reviews = new Map<string, ReviewWatch>();
  private readonly now: () => Date;
  private readonly startedAt: Date;
  private readonly onChange: (reviewId: string, status: AgentStatusView) => void;
  private readonly onReceived: (reviewId: string, upTo: number) => void;

  /**
   * `onChange` hears of each change of a review's status. It must not throw.
   * Timers come from the global `setTimeout`, so tests that replace `now`
   * must also fake the timers.
   */
  constructor(options: {
    onChange: (reviewId: string, status: AgentStatusView) => void;
    /** Hears each time the agent reads further into a review's events. It must not throw. */
    onReceived?: (reviewId: string, upTo: number) => void;
    now?: () => Date;
  }) {
    this.onChange = options.onChange;
    this.onReceived = options.onReceived ?? (() => {});
    this.now = options.now ?? (() => new Date());
    this.startedAt = this.now();
  }

  status(reviewId: string): AgentStatusView {
    const review = this.reviews.get(reviewId);
    return review
      ? { watching: review.watching, since: review.since.toISOString() }
      : { watching: false, since: this.startedAt.toISOString() };
  }

  /**
   * The newest sequence number the agent has read in the review since the
   * server started, or 0. The agent acts on only some events, so it has read
   * every event up to this number that it acts on.
   */
  received(reviewId: string): number {
    return this.reviews.get(reviewId)?.received ?? 0;
  }

  /** Record that `watch` or `wait` handed the agent every event up to `upTo`. */
  markReceived(reviewId: string, upTo: number): void {
    const review = this.review(reviewId);
    if (upTo <= review.received) return;
    review.received = upTo;
    this.onReceived(reviewId, upTo);
  }

  /** Count an open `watch` connection. Call the returned function once, when it closes. */
  openStream(reviewId: string): () => void {
    const review = this.review(reviewId);
    review.streams++;
    this.update(reviewId);
    return once(() => {
      review.streams--;
      this.update(reviewId);
    });
  }

  /**
   * Count an agent request that runs now. Call the returned function once,
   * when it ends. The agent then keeps watching for `ACTIVITY_GRACE_MS`.
   */
  startRequest(reviewId: string): () => void {
    const review = this.review(reviewId);
    review.running++;
    this.update(reviewId);
    return once(() => {
      review.running--;
      review.graceUntil = Math.max(review.graceUntil, this.now().getTime() + ACTIVITY_GRACE_MS);
      this.update(reviewId);
    });
  }

  /** Stop every timer, so a server that stops leaves nothing pending. */
  stop(): void {
    for (const review of this.reviews.values()) clearTimeout(review.timer);
  }

  private review(reviewId: string): ReviewWatch {
    let review = this.reviews.get(reviewId);
    if (!review) {
      review = {
        streams: 0,
        received: 0,
        running: 0,
        graceUntil: 0,
        watching: false,
        since: this.startedAt,
      };
      this.reviews.set(reviewId, review);
    }
    return review;
  }

  private update(reviewId: string): void {
    const review = this.review(reviewId);
    const now = this.now();
    clearTimeout(review.timer);
    review.timer = undefined;
    const active = review.streams > 0 || review.running > 0;
    const watching = active || now.getTime() < review.graceUntil;
    if (!active && watching) {
      review.timer = setTimeout(() => this.update(reviewId), review.graceUntil - now.getTime());
      review.timer.unref?.();
    }
    if (watching === review.watching) return;
    review.watching = watching;
    review.since = now;
    this.onChange(reviewId, { watching, since: now.toISOString() });
  }
}

function once(action: () => void): () => void {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    action();
  };
}
