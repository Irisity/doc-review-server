import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fakeEventStreams } from '../../test/fake-event-stream';
import { useReviewEvents } from './useReviewEvents';

function watch(reviewId = 'r1') {
  const fake = fakeEventStreams();
  const onReload = vi.fn();
  const hook = renderHook(
    ({ id }: { id: string }) => useReviewEvents(id, fake.EventSource, onReload),
    { initialProps: { id: reviewId } },
  );
  return { ...fake, onReload, hook };
}

describe('useReviewEvents', () => {
  it("opens one stream on the review's events", () => {
    const { streams } = watch('r 1');
    expect(streams.map((s) => s.url)).toEqual(['/api/v1/reviews/r%201/events']);
  });

  it('rereads everything on the first open and on every reconnect', () => {
    const { latest, onReload } = watch();
    latest().open();
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(onReload).toHaveBeenLastCalledWith({ review: true, comments: true, newRevision: false });
    latest().error();
    latest().open();
    expect(onReload).toHaveBeenCalledTimes(2);
  });

  it('rereads what an event changed', () => {
    const { latest, onReload } = watch();
    latest().send({ v: 1, seq: 3, type: 'comment.created', review: 'r1' });
    expect(onReload).toHaveBeenCalledWith({ review: false, comments: true, newRevision: false });
  });

  it('gives no agent status until the first agent.status event, then the latest one', () => {
    const { latest, hook } = watch();
    expect(hook.result.current.status).toBeNull();
    latest().send({ v: 1, type: 'agent.status', review: 'r1', watching: true, since: 'a' });
    latest().send({ v: 1, type: 'agent.status', review: 'r1', watching: false, since: 'b' });
    expect(hook.result.current.status).toEqual({ watching: false, since: 'b' });
  });

  it('gives how far the agent has read once an agent.received event arrives', () => {
    const { latest, hook, onReload } = watch();
    expect(hook.result.current.received).toBeNull();
    latest().send({ v: 1, type: 'agent.received', review: 'r1', upTo: 7 });
    expect(hook.result.current.received).toBe(7);
    expect(onReload).not.toHaveBeenCalled();
  });

  it("closes the stream when the review changes, and drops the old review's status", () => {
    const { streams, latest, hook } = watch('r1');
    latest().send({ v: 1, type: 'agent.status', review: 'r1', watching: true, since: 'a' });
    latest().send({ v: 1, type: 'agent.received', review: 'r1', upTo: 7 });
    hook.rerender({ id: 'r2' });
    expect(streams.map((s) => [s.url, s.closed])).toEqual([
      ['/api/v1/reviews/r1/events', true],
      ['/api/v1/reviews/r2/events', false],
    ]);
    expect(hook.result.current).toEqual({ status: null, received: null });
  });

  it('closes the stream when the page unmounts', () => {
    const { latest, hook } = watch();
    hook.unmount();
    expect(latest().closed).toBe(true);
  });

  it('calls the newest onReload, and keeps its stream when onReload changes', () => {
    const fake = fakeEventStreams();
    const older = vi.fn();
    const newer = vi.fn();
    const hook = renderHook(
      ({ onReload }: { onReload: () => void }) => useReviewEvents('r1', fake.EventSource, onReload),
      { initialProps: { onReload: older } },
    );
    hook.rerender({ onReload: newer });
    expect(fake.streams).toHaveLength(1);
    fake.latest().open();
    expect(older).not.toHaveBeenCalled();
    expect(newer).toHaveBeenCalledTimes(1);
  });
});
