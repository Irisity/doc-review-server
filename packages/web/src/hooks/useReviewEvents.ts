import { useEffect, useEffectEvent, useState } from 'react';
import { reviewEventsUrl } from '../lib/api';
import { eventEffect, RELOAD_ALL, type AgentStatus, type Reload } from '../lib/review-events';

/** The part of an `EventSource` that the page uses. */
export interface EventStream {
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent<string>) => void) | null;
  close(): void;
}

/** Opens an event stream, as the browser's `EventSource` does. Tests pass a fake. */
export type EventStreamConstructor = new (url: string) => EventStream;

/** What the page knows about the agent from the event stream. */
export interface LiveAgent {
  /** The agent status the stream last gave, or null before the first one arrives. */
  status: AgentStatus | null;
  /** The newest sequence number the agent has read, or null before the stream says. */
  received: number | null;
}

/**
 * Hold one event stream for the review in view, and return what it last said
 * about the agent.
 *
 * `onReload` runs on every open of the stream, the first and each reconnect,
 * because the stream replays no event written before it first opened. It
 * also runs on each event that changes what the page shows.
 *
 * The stream closes when the review changes or the page unmounts. Without
 * an `EventStreamConstructor`, as in a test that passes none, the page gets
 * no live updates.
 */
export function useReviewEvents(
  reviewId: string | undefined,
  EventStreamClass: EventStreamConstructor | undefined,
  onReload: (reload: Reload) => void,
): LiveAgent {
  const [status, setStatus] = useState<{ key: string; value: AgentStatus } | null>(null);
  const [received, setReceived] = useState<{ key: string; value: number } | null>(null);
  const reload = useEffectEvent(onReload);

  useEffect(() => {
    if (!reviewId || !EventStreamClass) return;
    const stream = new EventStreamClass(reviewEventsUrl(reviewId));
    stream.onopen = () => reload(RELOAD_ALL);
    stream.onmessage = (message) => {
      const effect = eventEffect(message.data);
      if (!effect) return;
      if ('status' in effect) setStatus({ key: reviewId, value: effect.status });
      else if ('received' in effect) setReceived({ key: reviewId, value: effect.received });
      else reload(effect.reload);
    };
    return () => stream.close();
  }, [reviewId, EventStreamClass]);

  return {
    status: status && status.key === reviewId ? status.value : null,
    received: received && received.key === reviewId ? received.value : null,
  };
}
