import {
  anchorLines,
  placeSelection,
  reanchor,
  sourceChanges,
  type Anchor,
  type AnchorHint,
  type FormatPlugin,
  type LineRange,
  type RevisionText,
  type Selection,
  type SourceChange,
} from '@doc-review/core';

/** A comment's anchor on one revision of its document. */
export interface AnchorRecord {
  commentId: string;
  /** The revision's number. */
  revision: number;
  anchor: Anchor;
  /** The source lines the anchor covers, or null when it is orphaned. */
  lines: LineRange | null;
}

/** The storage that anchoring needs. */
export interface AnchorStore {
  /** The text of a document's revision, or undefined when it has no such revision. */
  revisionContent(documentId: string, number: number): string | undefined;
  /** The SHA-256 of a document's revision, or undefined when it has no such revision. */
  revisionHash(documentId: string, number: number): string | undefined;
  /** The document's path from its repository's root, or undefined when it doesn't exist. */
  documentPath(documentId: string): string | undefined;
  /** The number of the document's latest revision, or undefined when it has none. */
  latestRevisionNumber(documentId: string): number | undefined;
  insertAnchor(documentId: string, record: AnchorRecord): void;
  /** The comment's anchors, oldest revision first. */
  anchorsOf(commentId: string): AnchorRecord[];
}

/** How many rendered revisions `Anchoring` keeps. */
const CACHE_SIZE = 16;

/**
 * Places comments on revisions and carries them to newer ones, as the
 * design's Anchoring section describes. It renders each revision it needs
 * once, and keeps the latest few, because a publish or a comment on an older
 * revision reads the same revisions for every comment. The cache checks the
 * stored hash of a revision on every read, so a revision number that a
 * rolled-back publish reuses never reads stale text.
 */
export class Anchoring {
  private readonly store: AnchorStore;
  private readonly formatFor: (path: string) => FormatPlugin;
  private readonly cache = new Map<string, { sha256: string; text: RevisionText }>();

  /** `formatFor` gives the format of the document at a path. */
  constructor(store: AnchorStore, formatFor: (path: string) => FormatPlugin) {
    this.store = store;
    this.formatFor = formatFor;
  }

  /**
   * A revision's text with its rendered text. The revision must exist. Each
   * call reads the stored hash, and it reuses a cached rendering only when
   * that hash equals the cached one. It reads the stored text only on a miss.
   */
  revisionText(documentId: string, number: number): RevisionText {
    const key = `${documentId}:${number}`;
    const sha256 = this.store.revisionHash(documentId, number);
    if (sha256 === undefined) throw new Error(`Document ${documentId} has no revision ${number}.`);
    const cached = this.cache.get(key);
    this.cache.delete(key);
    if (cached && cached.sha256 === sha256) {
      this.cache.set(key, cached);
      return cached.text;
    }
    const source = this.store.revisionContent(documentId, number);
    if (source === undefined) throw new Error(`Document ${documentId} has no revision ${number}.`);
    const path = this.store.documentPath(documentId);
    if (path === undefined) throw new Error(`Document ${documentId} does not exist.`);
    const format = this.formatFor(path);
    const text = { source, rendered: format.render(source).rendered, readQuote: format.readQuote };
    if (this.cache.size >= CACHE_SIZE) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, { sha256, text });
    return text;
  }

  /**
   * The anchor of a reviewer's selection on the revision they read, or null
   * when the revision holds no such text. Nothing is stored.
   */
  place(documentId: string, number: number, selection: Selection): AnchorRecord | null {
    const revision = this.revisionText(documentId, number);
    const anchor = placeSelection(revision, selection);
    if (!anchor) return null;
    return { commentId: '', revision: number, anchor, lines: anchorLines(anchor, revision) };
  }

  /**
   * Carry a root comment's latest anchor through every newer revision of its
   * document, with no hints, and store an anchor for each. A comment made on
   * an older revision, and a thread that reopens, need this.
   *
   * The comment must have at least one anchor. Returns its latest anchor.
   */
  carryForward(commentId: string, documentId: string): AnchorRecord {
    let latest = this.latestAnchor(commentId);
    const last = this.store.latestRevisionNumber(documentId) ?? latest.revision;
    for (let number = latest.revision + 1; number <= last; number++) {
      latest = this.anchorOnto(commentId, documentId, number, undefined, new Map());
    }
    return latest;
  }

  /**
   * Anchor each of the given root comments on a document's new revision, and
   * store the anchors.
   *
   * - Each comment starts from its last anchor that wasn't orphaned.
   * - A comment whose latest anchor is orphaned gets no approximate match.
   * - `hints` holds the agent's hints, keyed by comment id.
   */
  anchorAll(
    commentIds: readonly string[],
    documentId: string,
    number: number,
    hints: ReadonlyMap<string, AnchorHint>,
  ): void {
    const changes = new Map<number, SourceChange[]>();
    for (const id of commentIds) this.anchorOnto(id, documentId, number, hints.get(id), changes);
  }

  private latestAnchor(commentId: string): AnchorRecord {
    const latest = this.store.anchorsOf(commentId).at(-1);
    if (!latest) throw new Error(`Comment ${commentId} has no anchor.`);
    return latest;
  }

  /**
   * Anchor a comment on revision `number`, and store the anchor.
   * `changes` caches the source changes to that revision by base revision.
   */
  private anchorOnto(
    commentId: string,
    documentId: string,
    number: number,
    hint: AnchorHint | undefined,
    changes: Map<number, SourceChange[]>,
  ): AnchorRecord {
    const anchors = this.store.anchorsOf(commentId);
    const latest = anchors.at(-1);
    const base = anchors.findLast((a) => a.anchor.status !== 'orphaned');
    if (!latest || !base) throw new Error(`Comment ${commentId} has no anchor to start from.`);
    const from = this.revisionText(documentId, base.revision);
    const next = this.revisionText(documentId, number);
    let baseChanges = changes.get(base.revision);
    if (!baseChanges) {
      baseChanges = sourceChanges(from.source, next.source);
      changes.set(base.revision, baseChanges);
    }
    const anchor = reanchor({ anchor: base.anchor, revision: from }, next, {
      hint,
      approximate: latest.anchor.status !== 'orphaned',
      changes: baseChanges,
    });
    const record = { commentId, revision: number, anchor, lines: anchorLines(anchor, next) };
    this.store.insertAnchor(documentId, record);
    return record;
  }
}
