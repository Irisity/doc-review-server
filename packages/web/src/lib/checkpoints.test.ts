import { describe, expect, it } from 'vitest';
import type { ReviewDocument } from './api';
import { defaultComparison, documentMark, isReviewed, revisionBanner } from './checkpoints';

/** A document with revisions 1 to `latest`, and the reader's checkpoint when given. */
function documentWith(latest: number, checkpoint?: number): ReviewDocument {
  return {
    id: 'plan',
    repository: 'org/repo',
    path: 'plan.md',
    revisions: Array.from({ length: latest }, (_, i) => ({
      number: i + 1,
      publishedAt: '2026-12-04T10:00:00Z',
    })),
    ...(checkpoint !== undefined && {
      checkpoint: { revision: checkpoint, reviewedAt: '2026-12-04T11:00:00Z' },
    }),
  };
}

describe('documentMark', () => {
  it('shows a check once the reader reviewed the latest revision', () => {
    expect(documentMark(documentWith(3, 3))).toBe('reviewed');
  });

  it('shows the new badge while revisions newer than the checkpoint exist', () => {
    expect(documentMark(documentWith(3, 2))).toBe('new');
  });

  it('shows neither without a checkpoint', () => {
    expect(documentMark(documentWith(3))).toBeNull();
  });
});

describe('isReviewed', () => {
  it('counts every revision at or before the checkpoint as reviewed', () => {
    const document = documentWith(4, 2);
    expect([1, 2, 3, 4].map((n) => isReviewed(document, n))).toEqual([true, true, false, false]);
  });

  it('counts nothing as reviewed without a checkpoint', () => {
    expect(isReviewed(documentWith(2), 1)).toBe(false);
  });
});

describe('defaultComparison', () => {
  it("compares the reader's checkpoint with the revision they read", () => {
    expect(defaultComparison(documentWith(5, 2), 4)).toEqual({ from: 2, to: 4 });
  });

  it('starts from the revision before when the checkpoint is not older than it', () => {
    expect(defaultComparison(documentWith(5, 4), 4)).toEqual({ from: 3, to: 4 });
    expect(defaultComparison(documentWith(5), 4)).toEqual({ from: 3, to: 4 });
  });

  it('runs from revision 1 to the latest for a reader of revision 1', () => {
    expect(defaultComparison(documentWith(3), 1)).toEqual({ from: 1, to: 3 });
  });

  it('has nothing to compare in a document with one revision', () => {
    expect(defaultComparison(documentWith(1), 1)).toBeNull();
  });
});

describe('revisionBanner', () => {
  it('offers the diff from the checkpoint to a reader of the latest revision', () => {
    expect(revisionBanner(documentWith(5, 3), { revision: 5 }, 5)).toEqual({
      text: '2 new revisions since you marked revision 3 as reviewed.',
      actions: [{ kind: 'show-changes', comparison: { from: 3, to: 5 } }],
    });
  });

  it('also offers the latest revision to a reader of an older one', () => {
    expect(revisionBanner(documentWith(4, 3), { revision: 3 }, 4)?.actions).toEqual([
      { kind: 'show-changes', comparison: { from: 3, to: 4 } },
      { kind: 'open-latest', revision: 4 },
    ]);
  });

  it('shows nothing to a reader who reviewed the latest revision', () => {
    expect(revisionBanner(documentWith(3, 3), { revision: 3 }, 3)).toBeNull();
  });

  it('shows nothing to a reader without a checkpoint until a revision arrives', () => {
    expect(revisionBanner(documentWith(3), { revision: 3 }, 3)).toBeNull();
    expect(revisionBanner(documentWith(3), { revision: 2 }, 3)).toBeNull();
  });

  it('tells a reader without a checkpoint which revision arrived, and offers its changes', () => {
    expect(revisionBanner(documentWith(3), { revision: 2 }, 2)).toEqual({
      text: 'Revision 3 arrived while you read.',
      actions: [
        { kind: 'show-changes', comparison: { from: 2, to: 3 } },
        { kind: 'open-latest', revision: 3 },
      ],
    });
  });

  it('names the range when several revisions arrived', () => {
    expect(revisionBanner(documentWith(4), { revision: 2 }, 2)?.text).toBe(
      'Revisions 3 to 4 arrived while you read.',
    );
  });

  it('offers a diff from either side of the diff in view to the latest revision', () => {
    expect(revisionBanner(documentWith(4, 1), { revision: 3, compare: 1 }, 3)?.actions).toEqual([
      { kind: 'include-new', comparison: { from: 1, to: 4 } },
      { kind: 'only-new', comparison: { from: 3, to: 4 } },
    ]);
  });

  it('shows nothing in a diff that already reaches the latest revision', () => {
    expect(revisionBanner(documentWith(4, 1), { revision: 4, compare: 1 }, 4)).toBeNull();
  });
});
