import { DatabaseSync } from 'node:sqlite';
import type { Anchor, AnchorStatus } from '@doc-review/core';
import type { AnchorRecord } from './anchors';
import type {
  Actor,
  AuthorKind,
  CommentRecord,
  CommentStore,
  LoggedEvent,
  ThreadState,
} from './comments';
import type { EventRecord } from './events';
import type { ImageStore, StoredImage } from './images';
import type { Checkpoint, ReviewStore } from './reviews';
import type { User } from './user';
import type {
  DocumentName,
  DocumentRecord,
  NewRevision,
  PublishStore,
  ReviewRecord,
  ReviewState,
} from './publish';

/**
 * The schema version this code writes. A later release that changes the
 * schema adds a migration that runs when the stored `user_version` is lower.
 */
export const SCHEMA_VERSION = 4;

// Schema version 1, which every store starts from, with the tables of the
// design's data model. MIGRATIONS bring it up to SCHEMA_VERSION.
const SCHEMA = `
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT
);

CREATE TABLE reviews (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  owner TEXT NOT NULL REFERENCES users (id),
  state TEXT NOT NULL CHECK (state IN ('open', 'closed')),
  created_at TEXT NOT NULL
);

CREATE TABLE documents (
  id TEXT PRIMARY KEY,
  review_id TEXT NOT NULL REFERENCES reviews (id) ON DELETE CASCADE,
  repository TEXT NOT NULL,
  path TEXT NOT NULL,
  UNIQUE (review_id, repository, path)
);
CREATE INDEX documents_by_name ON documents (repository, path);

CREATE TABLE revisions (
  id INTEGER PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  content TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  publisher TEXT NOT NULL REFERENCES users (id),
  published_at TEXT NOT NULL,
  note TEXT,
  UNIQUE (document_id, number)
);

CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  review_id TEXT NOT NULL REFERENCES reviews (id) ON DELETE CASCADE,
  document_id TEXT NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
  thread_id TEXT REFERENCES comments (id) ON DELETE CASCADE,
  author TEXT NOT NULL REFERENCES users (id),
  author_kind TEXT NOT NULL CHECK (author_kind IN ('human', 'agent')),
  body TEXT NOT NULL,
  sent_to_agent INTEGER NOT NULL DEFAULT 0,
  answers_seq INTEGER,
  state TEXT NOT NULL CHECK (state IN ('open', 'resolved')),
  resolved_by TEXT REFERENCES users (id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE anchors (
  comment_id TEXT NOT NULL REFERENCES comments (id) ON DELETE CASCADE,
  revision_id INTEGER NOT NULL REFERENCES revisions (id) ON DELETE CASCADE,
  quote TEXT NOT NULL,
  prefix TEXT NOT NULL,
  suffix TEXT NOT NULL,
  start_offset INTEGER,
  end_offset INTEGER,
  source_start INTEGER,
  source_end INTEGER,
  diagram_index INTEGER,
  status TEXT NOT NULL CHECK (status IN ('placed', 'moved', 'orphaned')),
  PRIMARY KEY (comment_id, revision_id)
);

CREATE TABLE checkpoints (
  review_id TEXT NOT NULL REFERENCES reviews (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id),
  document_id TEXT NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
  revision_number INTEGER NOT NULL,
  reviewed_at TEXT NOT NULL,
  PRIMARY KEY (review_id, user_id, document_id)
);

CREATE TABLE events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  review_id TEXT NOT NULL REFERENCES reviews (id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX events_by_review ON events (review_id, seq);
`;

/**
 * The migrations that bring a store from one schema version to the next. The
 * migration at index `i` turns version `i + 1` into version `i + 2`. A new
 * store gets `SCHEMA` and then every migration, so both paths end at the
 * same schema.
 */
const MIGRATIONS = [
  // Version 2 keeps each anchor's source lines, so reading comments renders
  // no revision. It also indexes the comment lookups and the deleted-comment
  // events that `wasDeleted` searches.
  `ALTER TABLE anchors ADD COLUMN line_start INTEGER;
   ALTER TABLE anchors ADD COLUMN line_end INTEGER;
   CREATE INDEX comments_by_review ON comments (review_id);
   CREATE INDEX comments_by_thread ON comments (thread_id);
   CREATE INDEX events_deleted_comment ON events (json_extract(payload, '$.comment'))
     WHERE type = 'comment.deleted';`,
  // Version 3 marks the agent's replies that plan a change to the document,
  // so the page knows when Update the docs has work to do.
  `ALTER TABLE comments ADD COLUMN planned_change INTEGER NOT NULL DEFAULT 0;`,
  // Version 4 stores the images that the tool uploads, once each, and the
  // image that each path of a revision named when the agent published it.
  `CREATE TABLE images (
     sha256 TEXT PRIMARY KEY,
     media_type TEXT NOT NULL,
     size INTEGER NOT NULL,
     content BLOB NOT NULL
   );
   CREATE TABLE revision_images (
     revision_id INTEGER NOT NULL REFERENCES revisions (id) ON DELETE CASCADE,
     path TEXT NOT NULL,
     sha256 TEXT NOT NULL REFERENCES images (sha256),
     PRIMARY KEY (revision_id, path)
   );
   CREATE INDEX revision_images_by_image ON revision_images (sha256);`,
];

export interface RevisionSummary {
  number: number;
  publishedAt: string;
  note?: string;
}

export interface DocumentWithRevisions extends DocumentRecord {
  revisions: RevisionSummary[];
}

export interface RevisionRecord extends RevisionSummary {
  content: string;
  sha256: string;
  /** The image that each path of the revision names, by path as the document writes it. */
  images: Record<string, string>;
}

type Row = Record<string, unknown>;

/**
 * The SQLite store. It is the only code that touches SQLite, so a change to
 * `node:sqlite`'s experimental API changes only this file.
 */
export class Store implements PublishStore, CommentStore, ReviewStore, ImageStore {
  private readonly db: DatabaseSync;
  /** The reviews that got events in the transaction that runs now. */
  private pendingReviews: Set<string> | null = null;
  private readonly commitListeners = new Set<(reviewIds: ReadonlySet<string>) => void>();

  /**
   * Open the store at `path`, or `:memory:` for a store that lives only as
   * long as the object. The schema is created on first open.
   *
   * Opening fails when the file holds a schema newer than this code knows,
   * because older code could damage data it doesn't understand.
   */
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    // Two servers can open the store at the same moment, when two commands
    // each start one. The busy timeout comes first, so the second waits for
    // the first's locks, including the one that switching to WAL takes.
    this.db.exec(
      'PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;',
    );
    try {
      // The version is read inside the transaction, so a server that waited
      // for another to create the schema sees it and creates nothing.
      this.transaction(() => {
        const version = this.schemaVersion();
        if (version > SCHEMA_VERSION) {
          throw new Error(
            `The store at ${path} has schema version ${version}, and this server knows only up to ${SCHEMA_VERSION}. Run a newer doc-review-server.`,
          );
        }
        if (version === 0) this.db.exec(SCHEMA);
        for (let v = Math.max(version, 1); v < SCHEMA_VERSION; v++) {
          this.db.exec(MIGRATIONS[v - 1]);
        }
        if (version < SCHEMA_VERSION) this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      });
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  private schemaVersion(): number {
    return (this.db.prepare('PRAGMA user_version').get() as Row).user_version as number;
  }

  close(): void {
    this.db.close();
  }

  /**
   * Call `listener` with the ids of the reviews that got events, each time
   * those events are committed. A listener must not throw. Returns a function
   * that removes the listener.
   */
  onEventsCommitted(listener: (reviewIds: ReadonlySet<string>) => void): () => void {
    this.commitListeners.add(listener);
    return () => this.commitListeners.delete(listener);
  }

  /** `work` must be synchronous and must not call `transaction` again. */
  transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    const reviews = new Set<string>();
    this.pendingReviews = reviews;
    let result: T;
    try {
      result = work();
      this.db.exec('COMMIT');
    } catch (error) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // SQLite may already have rolled the transaction back, as it does after SQLITE_FULL.
      }
      throw error;
    } finally {
      this.pendingReviews = null;
    }
    this.announce(reviews);
    return result;
  }

  private announce(reviewIds: ReadonlySet<string>): void {
    if (reviewIds.size === 0) return;
    for (const listener of this.commitListeners) listener(reviewIds);
  }

  saveUser(user: User): void {
    this.db
      .prepare(
        `INSERT INTO users (id, name, email) VALUES (:id, :name, :email)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, email = excluded.email`,
      )
      .run({ id: user.id, name: user.name, email: user.email ?? null });
  }

  getReview(id: string): ReviewRecord | undefined {
    const row = this.db.prepare('SELECT * FROM reviews WHERE id = ?').get(id) as Row | undefined;
    return row && toReview(row);
  }

  findNewestReview(owner: string, names: DocumentName[]): ReviewRecord | undefined {
    const row = this.db
      .prepare(
        `SELECT r.* FROM json_each(:names) n
         JOIN documents d
           ON d.repository = json_extract(n.value, '$.repository')
          AND d.path = json_extract(n.value, '$.path')
         JOIN reviews r ON r.id = d.review_id
         WHERE r.owner = :owner
         ORDER BY r.created_at DESC, r.rowid DESC
         LIMIT 1`,
      )
      .get({
        owner,
        names: JSON.stringify(names.map(({ repository, path }) => ({ repository, path }))),
      }) as Row | undefined;
    return row && toReview(row);
  }

  createReview(review: ReviewRecord): void {
    this.db
      .prepare(
        `INSERT INTO reviews (id, title, owner, state, created_at)
         VALUES (:id, :title, :owner, :state, :createdAt)`,
      )
      .run({ ...review });
  }

  setReviewState(id: string, state: ReviewState): void {
    this.db.prepare('UPDATE reviews SET state = ? WHERE id = ?').run(state, id);
  }

  setReviewTitle(id: string, title: string): void {
    this.db.prepare('UPDATE reviews SET title = ? WHERE id = ?').run(title, id);
  }

  findDocument(reviewId: string, name: DocumentName): DocumentRecord | undefined {
    const row = this.db
      .prepare('SELECT * FROM documents WHERE review_id = ? AND repository = ? AND path = ?')
      .get(reviewId, name.repository, name.path) as Row | undefined;
    return row && toDocument(row);
  }

  getDocument(reviewId: string, documentId: string): DocumentRecord | undefined {
    const row = this.db
      .prepare('SELECT * FROM documents WHERE review_id = ? AND id = ?')
      .get(reviewId, documentId) as Row | undefined;
    return row && toDocument(row);
  }

  createDocument(document: DocumentRecord): void {
    this.db
      .prepare(
        `INSERT INTO documents (id, review_id, repository, path)
         VALUES (:id, :reviewId, :repository, :path)`,
      )
      .run({ ...document });
  }

  latestRevision(documentId: string): { number: number; sha256: string } | undefined {
    const row = this.db
      .prepare(
        'SELECT number, sha256 FROM revisions WHERE document_id = ? ORDER BY number DESC LIMIT 1',
      )
      .get(documentId) as Row | undefined;
    return row && { number: row.number as number, sha256: row.sha256 as string };
  }

  addRevision(revision: NewRevision): void {
    const { images, ...row } = revision;
    const result = this.db
      .prepare(
        `INSERT INTO revisions (document_id, number, content, sha256, publisher, published_at, note)
         VALUES (:documentId, :number, :content, :sha256, :publisher, :publishedAt, :note)`,
      )
      .run({ ...row, note: row.note ?? null });
    const insert = this.db.prepare(
      'INSERT INTO revision_images (revision_id, path, sha256) VALUES (?, ?, ?)',
    );
    for (const [path, sha256] of images ?? []) insert.run(result.lastInsertRowid, path, sha256);
  }

  revisionImages(documentId: string, number: number): Map<string, string> {
    const rows = this.db
      .prepare(
        `SELECT ri.path, ri.sha256 FROM revision_images ri
         JOIN revisions r ON r.id = ri.revision_id
         WHERE r.document_id = ? AND r.number = ? ORDER BY ri.path`,
      )
      .all(documentId, number) as Row[];
    return new Map(rows.map((row) => [row.path as string, row.sha256 as string]));
  }

  hasImage(sha256: string): boolean {
    return this.db.prepare('SELECT 1 FROM images WHERE sha256 = ?').get(sha256) !== undefined;
  }

  saveImage(image: StoredImage): boolean {
    const result = this.db
      .prepare(
        `INSERT INTO images (sha256, media_type, size, content) VALUES (?, ?, ?, ?)
         ON CONFLICT (sha256) DO NOTHING`,
      )
      .run(image.sha256, image.mediaType, image.content.length, image.content);
    return Number(result.changes) > 0;
  }

  reviewImage(reviewId: string, sha256: string): StoredImage | undefined {
    const row = this.db
      .prepare(
        `SELECT i.sha256, i.media_type, i.content FROM images i
         WHERE i.sha256 = :sha256 AND EXISTS (
           SELECT 1 FROM revision_images ri
           JOIN revisions r ON r.id = ri.revision_id
           JOIN documents d ON d.id = r.document_id
           WHERE ri.sha256 = :sha256 AND d.review_id = :reviewId)`,
      )
      .get({ sha256, reviewId }) as Row | undefined;
    return (
      row && {
        sha256: row.sha256 as string,
        mediaType: row.media_type as string,
        content: row.content as Uint8Array,
      }
    );
  }

  /** The review's documents in the order they were added, each with its revisions, oldest first. */
  listDocuments(reviewId: string): DocumentWithRevisions[] {
    const documents = this.db
      .prepare('SELECT * FROM documents WHERE review_id = ? ORDER BY rowid')
      .all(reviewId) as Row[];
    const revisions = this.db.prepare(
      'SELECT number, published_at, note FROM revisions WHERE document_id = ? ORDER BY number',
    );
    return documents.map((row) => ({
      ...toDocument(row),
      revisions: (revisions.all(row.id as string) as Row[]).map(toRevisionSummary),
    }));
  }

  getRevision(documentId: string, number: number): RevisionRecord | undefined {
    const row = this.db
      .prepare(
        `SELECT number, published_at, note, content, sha256 FROM revisions
         WHERE document_id = ? AND number = ?`,
      )
      .get(documentId, number) as Row | undefined;
    return (
      row && {
        ...toRevisionSummary(row),
        content: row.content as string,
        sha256: row.sha256 as string,
        images: Object.fromEntries(this.revisionImages(documentId, number)),
      }
    );
  }

  getCheckpoint(userId: string, documentId: string): Checkpoint | undefined {
    const row = this.db
      .prepare(
        `SELECT revision_number, reviewed_at FROM checkpoints
         WHERE user_id = ? AND document_id = ?`,
      )
      .get(userId, documentId) as Row | undefined;
    return row && toCheckpoint(row);
  }

  setCheckpoint(
    reviewId: string,
    userId: string,
    documentId: string,
    checkpoint: Checkpoint,
  ): void {
    this.db
      .prepare(
        `INSERT INTO checkpoints (review_id, user_id, document_id, revision_number, reviewed_at)
         VALUES (:reviewId, :userId, :documentId, :revision, :reviewedAt)
         ON CONFLICT (review_id, user_id, document_id) DO UPDATE SET
           revision_number = excluded.revision_number, reviewed_at = excluded.reviewed_at`,
      )
      .run({ reviewId, userId, documentId, ...checkpoint });
  }

  /** The user's checkpoint on each document of the review, by document id. */
  checkpointsOf(reviewId: string, userId: string): Map<string, Checkpoint> {
    const rows = this.db
      .prepare(
        `SELECT document_id, revision_number, reviewed_at FROM checkpoints
         WHERE review_id = ? AND user_id = ?`,
      )
      .all(reviewId, userId) as Row[];
    return new Map(rows.map((row) => [row.document_id as string, toCheckpoint(row)]));
  }

  openThreadsBy(userId: string, documentId: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM comments
         WHERE document_id = ? AND author = ? AND author_kind = 'human'
           AND thread_id IS NULL AND state = 'open'`,
      )
      .get(documentId, userId) as Row;
    return row.count as number;
  }

  userName(id: string): string | undefined {
    const row = this.db.prepare('SELECT name FROM users WHERE id = ?').get(id) as Row | undefined;
    return row?.name as string | undefined;
  }

  revisionContent(documentId: string, number: number): string | undefined {
    const row = this.db
      .prepare('SELECT content FROM revisions WHERE document_id = ? AND number = ?')
      .get(documentId, number) as Row | undefined;
    return row?.content as string | undefined;
  }

  documentPath(documentId: string): string | undefined {
    const row = this.db.prepare('SELECT path FROM documents WHERE id = ?').get(documentId) as
      | Row
      | undefined;
    return row?.path as string | undefined;
  }

  revisionHash(documentId: string, number: number): string | undefined {
    const row = this.db
      .prepare('SELECT sha256 FROM revisions WHERE document_id = ? AND number = ?')
      .get(documentId, number) as Row | undefined;
    return row?.sha256 as string | undefined;
  }

  latestRevisionNumber(documentId: string): number | undefined {
    return this.latestRevision(documentId)?.number;
  }

  /**
   * The newest reviews first that `owner` owns and that hold the document
   * `repository` and `path` name.
   */
  reviewsHolding(owner: string, name: DocumentName): ReviewRecord[] {
    const rows = this.db
      .prepare(
        `SELECT r.* FROM reviews r JOIN documents d ON d.review_id = r.id
         WHERE r.owner = ? AND d.repository = ? AND d.path = ?
         ORDER BY r.created_at DESC, r.rowid DESC`,
      )
      .all(owner, name.repository, name.path) as Row[];
    return rows.map(toReview);
  }

  getComment(id: string): CommentRecord | undefined {
    const row = this.db.prepare('SELECT * FROM comments WHERE id = ?').get(id) as Row | undefined;
    return row && toComment(row);
  }

  insertComment(comment: CommentRecord): void {
    this.db
      .prepare(
        `INSERT INTO comments (id, review_id, document_id, thread_id, author, author_kind, body,
           sent_to_agent, answers_seq, planned_change, state, resolved_by, created_at, updated_at)
         VALUES (:id, :reviewId, :documentId, :threadId, :author, :authorKind, :body,
           :sentToAgent, :answersSeq, :plannedChange, :state, :resolvedBy, :createdAt, :updatedAt)`,
      )
      .run({
        id: comment.id,
        reviewId: comment.reviewId,
        documentId: comment.documentId,
        threadId: comment.threadId,
        author: comment.author,
        authorKind: comment.authorKind,
        body: comment.body,
        sentToAgent: comment.sentToAgent ? 1 : 0,
        answersSeq: comment.answersSeq,
        plannedChange: comment.plannedChange ? 1 : 0,
        state: comment.state,
        resolvedBy: comment.resolvedBy,
        createdAt: comment.createdAt,
        updatedAt: comment.updatedAt,
      });
  }

  updateCommentBody(id: string, body: string, at: string): void {
    this.db.prepare('UPDATE comments SET body = ?, updated_at = ? WHERE id = ?').run(body, at, id);
  }

  /**
   * Set a root comment's thread state. The resolver's kind lives in the
   * resolve event, because the agent resolves as the author's user.
   */
  setThreadState(id: string, state: ThreadState, by: Actor | null, at: string): void {
    this.db
      .prepare('UPDATE comments SET state = ?, resolved_by = ?, updated_at = ? WHERE id = ?')
      .run(state, by?.user.id ?? null, at, id);
  }

  deleteComment(id: string): void {
    this.db.prepare('DELETE FROM comments WHERE id = ?').run(id);
  }

  hasLaterReply(comment: CommentRecord): boolean {
    const row = this.db
      .prepare(
        `SELECT 1 FROM comments
         WHERE thread_id = :thread
           AND rowid > (SELECT rowid FROM comments WHERE id = :id)
         LIMIT 1`,
      )
      .get({ thread: comment.threadId ?? comment.id, id: comment.id });
    return row !== undefined;
  }

  /** The review's comments, roots and replies alike, in the order they were written. */
  listComments(reviewId: string): CommentRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM comments WHERE review_id = ? ORDER BY rowid')
      .all(reviewId) as Row[];
    return rows.map(toComment);
  }

  insertAnchor(documentId: string, record: AnchorRecord): void {
    const { anchor, lines } = record;
    this.db
      .prepare(
        `INSERT INTO anchors (comment_id, revision_id, quote, prefix, suffix, start_offset,
           end_offset, source_start, source_end, diagram_index, status, line_start, line_end)
         VALUES (:commentId,
           (SELECT id FROM revisions WHERE document_id = :documentId AND number = :revision),
           :quote, :prefix, :suffix, :start, :end, :sourceStart, :sourceEnd, :diagramIndex,
           :status, :lineStart, :lineEnd)`,
      )
      .run({
        commentId: record.commentId,
        documentId,
        revision: record.revision,
        quote: anchor.quote,
        prefix: anchor.prefix,
        suffix: anchor.suffix,
        start: anchor.range?.start ?? null,
        end: anchor.range?.end ?? null,
        sourceStart: anchor.span?.start ?? null,
        sourceEnd: anchor.span?.end ?? null,
        diagramIndex: anchor.diagramIndex,
        status: anchor.status,
        lineStart: lines?.start ?? null,
        lineEnd: lines?.end ?? null,
      });
  }

  anchorsOf(commentId: string): AnchorRecord[] {
    const rows = this.db
      .prepare(
        `SELECT a.*, r.number FROM anchors a JOIN revisions r ON r.id = a.revision_id
         WHERE a.comment_id = ? ORDER BY r.number`,
      )
      .all(commentId) as Row[];
    return rows.map(toAnchorRecord);
  }

  /** The anchors of every root comment in the review, oldest revision first, by comment id. */
  anchorsOfReview(reviewId: string): Map<string, AnchorRecord[]> {
    const rows = this.db
      .prepare(
        `SELECT a.*, r.number FROM anchors a
         JOIN revisions r ON r.id = a.revision_id
         JOIN comments c ON c.id = a.comment_id
         WHERE c.review_id = ? ORDER BY r.number`,
      )
      .all(reviewId) as Row[];
    const byComment = new Map<string, AnchorRecord[]>();
    for (const row of rows) {
      const record = toAnchorRecord(row);
      const list = byComment.get(record.commentId) ?? [];
      list.push(record);
      byComment.set(record.commentId, list);
    }
    return byComment;
  }

  /** The ids of the document's open root comments, in the order they were written. */
  openRootComments(documentId: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT id FROM comments
         WHERE document_id = ? AND thread_id IS NULL AND state = 'open' ORDER BY rowid`,
      )
      .all(documentId) as Row[];
    return rows.map((row) => row.id as string);
  }

  /** The sequence number of the latest event about each comment of the review, by comment id. */
  latestCommentEvents(reviewId: string): Map<string, number> {
    const rows = this.db
      .prepare(
        `SELECT json_extract(payload, '$.comment') AS comment, MAX(seq) AS seq FROM events
         WHERE review_id = ? AND type LIKE 'comment.%' GROUP BY comment`,
      )
      .all(reviewId) as Row[];
    return new Map(rows.map((row) => [row.comment as string, row.seq as number]));
  }

  /** The kind of whoever resolved each resolved thread of the review, by root comment id. */
  resolverKinds(reviewId: string): Map<string, AuthorKind> {
    const rows = this.db
      .prepare(
        `SELECT json_extract(payload, '$.comment') AS comment,
                json_extract(payload, '$.by.kind') AS kind
         FROM events WHERE review_id = ? AND type = 'comment.resolved' ORDER BY seq`,
      )
      .all(reviewId) as Row[];
    return new Map(rows.map((row) => [row.comment as string, row.kind as AuthorKind]));
  }

  getEvent(reviewId: string, seq: number): LoggedEvent | undefined {
    const row = this.db
      .prepare('SELECT type, payload FROM events WHERE review_id = ? AND seq = ?')
      .get(reviewId, seq) as Row | undefined;
    return (
      row && {
        type: row.type as string,
        payload: JSON.parse(row.payload as string) as Record<string, unknown>,
      }
    );
  }

  wasDeleted(commentId: string): boolean {
    const row = this.db
      .prepare(
        `SELECT 1 FROM events
         WHERE type = 'comment.deleted' AND json_extract(payload, '$.comment') = ? LIMIT 1`,
      )
      .get(commentId);
    return row !== undefined;
  }

  /**
   * Append an event to the review's log, and return its sequence number.
   * Listeners hear of it once its transaction commits, or at once outside a
   * transaction.
   */
  appendEvent(reviewId: string, type: string, payload: object, at: string): number {
    const result = this.db
      .prepare('INSERT INTO events (review_id, type, payload, created_at) VALUES (?, ?, ?, ?)')
      .run(reviewId, type, JSON.stringify(payload), at);
    if (this.pendingReviews) this.pendingReviews.add(reviewId);
    else this.announce(new Set([reviewId]));
    return Number(result.lastInsertRowid);
  }

  /** The sequence number of the review's latest event, or 0 when it has none. */
  lastSeq(reviewId: string): number {
    const row = this.db
      .prepare('SELECT MAX(seq) AS seq FROM events WHERE review_id = ?')
      .get(reviewId) as Row;
    return (row.seq as number | null) ?? 0;
  }

  /** The sequence number of the review's latest event of type `type`, or 0 when it has none. */
  lastSeqOf(reviewId: string, type: string): number {
    const row = this.db
      .prepare('SELECT MAX(seq) AS seq FROM events WHERE review_id = ? AND type = ?')
      .get(reviewId, type) as Row;
    return (row.seq as number | null) ?? 0;
  }

  /** When the review's latest event of type `type` happened, or undefined when it has none. */
  lastEventAt(reviewId: string, type: string): string | undefined {
    const row = this.db
      .prepare(
        'SELECT created_at FROM events WHERE review_id = ? AND type = ? ORDER BY seq DESC LIMIT 1',
      )
      .get(reviewId, type) as Row | undefined;
    return row ? (row.created_at as string) : undefined;
  }

  /** The review's events after sequence number `after`, oldest first. */
  eventsAfter(reviewId: string, after: number): EventRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM events WHERE review_id = ? AND seq > ? ORDER BY seq')
      .all(reviewId, after) as Row[];
    return rows.map((row) => ({
      seq: row.seq as number,
      reviewId: row.review_id as string,
      type: row.type as string,
      payload: JSON.parse(row.payload as string) as Record<string, unknown>,
      createdAt: row.created_at as string,
    }));
  }
}

function toReview(row: Row): ReviewRecord {
  return {
    id: row.id as string,
    title: row.title as string,
    owner: row.owner as string,
    state: row.state as ReviewState,
    createdAt: row.created_at as string,
  };
}

function toDocument(row: Row): DocumentRecord {
  return {
    id: row.id as string,
    reviewId: row.review_id as string,
    repository: row.repository as string,
    path: row.path as string,
  };
}

function toRevisionSummary(row: Row): RevisionSummary {
  return {
    number: row.number as number,
    publishedAt: row.published_at as string,
    ...(row.note !== null && { note: row.note as string }),
  };
}

function toCheckpoint(row: Row): Checkpoint {
  return {
    revision: row.revision_number as number,
    reviewedAt: row.reviewed_at as string,
  };
}

function toComment(row: Row): CommentRecord {
  return {
    id: row.id as string,
    reviewId: row.review_id as string,
    documentId: row.document_id as string,
    threadId: (row.thread_id as string | null) ?? null,
    author: row.author as string,
    authorKind: row.author_kind as AuthorKind,
    body: row.body as string,
    sentToAgent: row.sent_to_agent === 1,
    answersSeq: (row.answers_seq as number | null) ?? null,
    plannedChange: row.planned_change === 1,
    state: row.state as ThreadState,
    resolvedBy: (row.resolved_by as string | null) ?? null,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

function toAnchorRecord(row: Row): AnchorRecord {
  const start = row.start_offset as number | null;
  const end = row.end_offset as number | null;
  const sourceStart = row.source_start as number | null;
  const sourceEnd = row.source_end as number | null;
  const lineStart = row.line_start as number | null;
  const lineEnd = row.line_end as number | null;
  const anchor: Anchor = {
    quote: row.quote as string,
    prefix: row.prefix as string,
    suffix: row.suffix as string,
    range: start === null || end === null ? null : { start, end },
    span:
      sourceStart === null || sourceEnd === null ? null : { start: sourceStart, end: sourceEnd },
    diagramIndex: (row.diagram_index as number | null) ?? null,
    status: row.status as AnchorStatus,
  };
  return {
    commentId: row.comment_id as string,
    revision: row.number as number,
    anchor,
    lines: lineStart === null || lineEnd === null ? null : { start: lineStart, end: lineEnd },
  };
}
