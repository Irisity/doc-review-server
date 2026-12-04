import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTIVITY_GRACE_MS, AgentStatus, type AgentStatusView } from './agent-status';

let changes: [string, AgentStatusView][];
let status: AgentStatus;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-04T10:00:00Z') });
  changes = [];
  status = new AgentStatus({ onChange: (review, view) => changes.push([review, view]) });
});

afterEach(() => {
  status.stop();
  vi.useRealTimers();
});

describe('agent status', () => {
  it('starts as not watching since the server started', () => {
    vi.advanceTimersByTime(5000);

    expect(status.status('r_1')).toEqual({ watching: false, since: '2026-12-04T10:00:00.000Z' });
  });

  it('counts the agent as watching while a watch connection stays open', () => {
    vi.advanceTimersByTime(1000);
    const close = status.openStream('r_1');
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect(status.status('r_1').watching).toBe(true);

    close();

    expect(changes).toEqual([
      ['r_1', { watching: true, since: '2026-12-04T10:00:01.000Z' }],
      ['r_1', { watching: false, since: '2026-12-04T11:00:01.000Z' }],
    ]);
  });

  it('keeps the agent watching for ten minutes after a request ends', () => {
    const end = status.startRequest('r_1');
    vi.advanceTimersByTime(30_000);
    end();

    vi.advanceTimersByTime(ACTIVITY_GRACE_MS - 1);
    expect(status.status('r_1').watching).toBe(true);
    vi.advanceTimersByTime(1);

    expect(status.status('r_1')).toEqual({ watching: false, since: '2026-12-04T10:10:30.000Z' });
    expect(changes.map(([, view]) => view.watching)).toEqual([true, false]);
  });

  it('restarts the ten minutes with each request', () => {
    status.startRequest('r_1')();
    vi.advanceTimersByTime(ACTIVITY_GRACE_MS - 1000);
    status.startRequest('r_1')();
    vi.advanceTimersByTime(ACTIVITY_GRACE_MS - 1000);

    expect(status.status('r_1').watching).toBe(true);
    expect(changes).toHaveLength(1);
  });

  it('tracks each review on its own', () => {
    status.openStream('r_1');

    expect(status.status('r_2').watching).toBe(false);
  });

  it('counts a closed connection only once', () => {
    const first = status.openStream('r_1');
    status.openStream('r_1');
    first();
    first();

    expect(status.status('r_1').watching).toBe(true);
  });
});
