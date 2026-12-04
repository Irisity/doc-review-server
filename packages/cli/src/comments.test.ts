import { describe, expect, it } from 'vitest';
import { formatThreads } from './comments';

type Review = Parameters<typeof formatThreads>[0];
type Thread = Parameters<typeof formatThreads>[1][number];

describe('formatThreads', () => {
  it('prints no control character from any field the server supplies', () => {
    const review: Review = {
      id: 'r_1',
      title: 'plan\u001b[2K\rtitle',
      state: 'open',
      url: 'http://127.0.0.1:1/r_1',
      documents: [],
    };
    const thread: Thread = {
      id: 'c_1',
      author: { name: 'Ann\u001ba', kind: 'human' },
      reviewer_text: 'Why?',
      sentToAgent: false,
      createdAt: '2026-12-03T10:00:00.000Z',
      updatedAt: '2026-12-03T10:00:00.000Z',
      repository: 'repo\ritory',
      document: 'docs/pl\u0007an.md',
      state: 'resolved',
      resolvedBy: { name: 'Bo\u009bb', kind: 'human' },
      anchor: { status: 'placed', quote: 'text', revision: 1, latest: true, lines: [1, 1] },
      replies: [
        {
          id: 'c_2',
          author: { name: 'Cy\u0000d', kind: 'agent' },
          reviewer_text: 'Because.',
          sentToAgent: false,
          createdAt: '2026-12-03T10:00:00.000Z',
          updatedAt: '2026-12-03T10:00:00.000Z',
        },
      ],
    };

    const output = formatThreads(review, [thread]);

    // eslint-disable-next-line no-control-regex -- the check looks for control characters
    expect(output).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
    expect(output).toContain('Review r_1 "plan�[2K�title"');
    expect(output).toContain('on docs/pl�an.md in repo�itory');
    expect(output).toContain('Comment c_1 by Ann�a (person)');
    expect(output).toContain('resolved by Bo�b (person)');
    expect(output).toContain('Reply c_2 by Cy�d (agent)');
  });
});
