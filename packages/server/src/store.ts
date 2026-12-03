import { DatabaseSync } from 'node:sqlite';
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
export const SCHEMA_VERSION = 1;

// The tables follow the design's data model. Comments, anchors and
// checkpoints arrive with later phases, but their tables exist from the
// first schema, so no early store needs a migration to gain them.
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
}

export interface EventRecord {
  seq: number;
  reviewId: string;
  type: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

type Row = Record<string, unknown>;

/**
 * The SQLite store. It is the only code that touches SQLite, so a change to
 * `node:sqlite`'s experimental API changes only this file.
 */
export class Store implements PublishStore {
  private readonly db: DatabaseSync;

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
        if (version === 0) {
          this.db.exec(SCHEMA);
          this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
        }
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

  /** `work` must be synchronous and must not call `transaction` again. */
  transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // SQLite may already have rolled the transaction back, as it does after SQLITE_FULL.
      }
      throw error;
    }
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
    this.db
      .prepare(
        `INSERT INTO revisions (document_id, number, content, sha256, publisher, published_at, note)
         VALUES (:documentId, :number, :content, :sha256, :publisher, :publishedAt, :note)`,
      )
      .run({ ...revision, note: revision.note ?? null });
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
      }
    );
  }

  appendEvent(reviewId: string, type: string, payload: object, at: string): number {
    const result = this.db
      .prepare('INSERT INTO events (review_id, type, payload, created_at) VALUES (?, ?, ?, ?)')
      .run(reviewId, type, JSON.stringify(payload), at);
    return Number(result.lastInsertRowid);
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
