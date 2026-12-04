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

/**
 * Hold one event stream for the review in view, and return the agent status
 * it last gave, or null before the first one arrives.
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
): AgentStatus | null {
  const [status, setStatus] = useState<{ key: string; value: AgentStatus } | null>(null);
  const reload = useEffectEvent(onReload);

  useEffect(() => {
    if (!reviewId || !EventStreamClass) return;
    const stream = new EventStreamClass(reviewEventsUrl(reviewId));
    stream.onopen = () => reload(RELOAD_ALL);
    stream.onmessage = (message) => {
      const effect = eventEffect(message.data);
      if (effect && 'status' in effect) setStatus({ key: reviewId, value: effect.status });
      else if (effect) reload(effect.reload);
    };
    return () => stream.close();
  }, [reviewId, EventStreamClass]);

  return status && status.key === reviewId ? status.value : null;
}
