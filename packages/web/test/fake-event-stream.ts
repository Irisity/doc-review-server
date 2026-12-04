import { act } from '@testing-library/react';
import type { EventStream, EventStreamConstructor } from '../src/hooks/useReviewEvents';

/** A stand-in for one `EventSource`, which the test opens, sends messages to and breaks. */
export interface FakeStream extends EventStream {
  readonly url: string;
  readonly closed: boolean;
  /** Opens the connection, as the first connect and every reconnect do. */
  open(): void;
  /** Sends one message whose data is `event` as JSON. */
  send(event: object): void;
  /** Breaks the connection, as a dropped network does. `open` then reconnects it. */
  error(): void;
}

/**
 * A constructor to pass as the page's `eventSource`, and every stream the
 * page opened with it, oldest first.
 */
export function fakeEventStreams() {
  const streams: FakeStream[] = [];

  class Fake implements FakeStream {
    onopen: EventStream['onopen'] = null;
    onmessage: EventStream['onmessage'] = null;
    onerror: ((event: Event) => void) | null = null;
    closed = false;
    readonly url: string;

    constructor(url: string) {
      this.url = url;
      streams.push(this);
    }

    open() {
      act(() => this.onopen?.(new Event('open')));
    }

    send(event: object) {
      const message = new MessageEvent('message', { data: JSON.stringify(event) });
      act(() => this.onmessage?.(message));
    }

    error() {
      act(() => this.onerror?.(new Event('error')));
    }

    close() {
      this.closed = true;
    }
  }

  return {
    EventSource: Fake as EventStreamConstructor,
    streams,
    latest: () => streams[streams.length - 1],
  };
}
