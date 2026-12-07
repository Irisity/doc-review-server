import type { ReviewDocument } from './api';

/** The document's latest revision number. */
export function latestOf(document: ReviewDocument): number {
  return document.revisions[document.revisions.length - 1]?.number ?? 1;
}

/**
 * What the document list shows beside a document: a check once the reader
 * has marked its latest revision as reviewed, a "new" badge while it has
 * revisions newer than the reader's checkpoint, and nothing without a
 * checkpoint.
 */
export function documentMark(document: ReviewDocument): 'reviewed' | 'new' | null {
  const checkpoint = document.checkpoint?.revision;
  if (checkpoint === undefined) return null;
  return checkpoint >= latestOf(document) ? 'reviewed' : 'new';
}

/**
 * Whether the reader has already reviewed `revision`. A checkpoint only
 * moves forward, so every revision at or before it counts as reviewed.
 */
export function isReviewed(document: ReviewDocument, revision: number): boolean {
  const checkpoint = document.checkpoint?.revision;
  return checkpoint !== undefined && revision <= checkpoint;
}

/** The two revisions a diff compares: `from` the older, `to` the newer. */
export interface Comparison {
  from: number;
  to: number;
}

/**
 * The diff that the diff switch opens for a reader of revision `reading`,
 * or null when the document has only one revision.
 *
 * - The diff compares the reader's checkpoint with the revision they read.
 * - Without a checkpoint older than that revision, it starts from the
 *   revision before.
 * - A reader of revision 1 has nothing before it, so the diff runs from
 *   revision 1 to the latest.
 */
export function defaultComparison(document: ReviewDocument, reading: number): Comparison | null {
  const latest = latestOf(document);
  if (document.revisions.length < 2) return null;
  if (reading <= 1) return { from: 1, to: latest };
  const checkpoint = document.checkpoint?.revision;
  if (checkpoint !== undefined && checkpoint < reading) return { from: checkpoint, to: reading };
  return { from: reading - 1, to: reading };
}

/** What the reader sees: one revision in full, or the diff from `compare` to `revision`. */
export interface View {
  revision: number;
  compare?: number;
}

/** One thing the banner offers. */
export type BannerAction =
  | { kind: 'show-changes'; comparison: Comparison }
  | { kind: 'open-latest'; revision: number }
  | { kind: 'include-new'; comparison: Comparison }
  | { kind: 'only-new'; comparison: Comparison };

/** The banner about newer revisions: what it says and what it offers. */
export interface Banner {
  text: string;
  actions: BannerAction[];
}

function revisions(count: number): string {
  return count === 1 ? '1 new revision' : `${count} new revisions`;
}

/**
 * The banner about revisions newer than the reader has seen, or null when
 * the page shows none. `seen` is the latest revision the page showed the
 * reader of this document, or undefined before it showed any.
 *
 * - A reader with a checkpoint sees the banner while newer revisions exist.
 * - A reader without one sees it only once a revision arrives while they read.
 * - In a diff, the banner shows only while the diff stops short of the
 *   latest revision, and it offers to move the diff's newer side there.
 * - In full, it offers the diff to the latest revision, and the latest
 *   revision itself when the reader reads an older one.
 */
export function revisionBanner(
  document: ReviewDocument,
  view: View,
  seen: number | undefined,
): Banner | null {
  const latest = latestOf(document);
  const checkpoint = document.checkpoint?.revision;
  const sinceCheckpoint = checkpoint !== undefined && checkpoint < latest;
  const arrived = seen !== undefined && seen < latest;
  if (!sinceCheckpoint && !arrived) return null;

  const text = sinceCheckpoint
    ? `${revisions(latest - checkpoint!)} since you marked revision ${checkpoint} as reviewed.`
    : latest - seen! === 1
      ? `Revision ${latest} arrived while you read.`
      : `Revisions ${seen! + 1} to ${latest} arrived while you read.`;

  if (view.compare !== undefined) {
    if (view.revision >= latest) return null;
    return {
      text,
      actions: [
        { kind: 'include-new', comparison: { from: view.compare, to: latest } },
        { kind: 'only-new', comparison: { from: view.revision, to: latest } },
      ],
    };
  }

  const from = sinceCheckpoint ? checkpoint! : view.revision < latest ? view.revision : latest - 1;
  const actions: BannerAction[] = [];
  if (from >= 1 && from < latest) {
    actions.push({ kind: 'show-changes', comparison: { from, to: latest } });
  }
  if (view.revision < latest) actions.push({ kind: 'open-latest', revision: latest });
  return { text, actions };
}
