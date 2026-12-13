import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SCHEMA_VERSION, Store } from './store';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'doc-review-store-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('Store', () => {
  it('creates the schema once, and a second open keeps the data', () => {
    const path = join(dir, 'doc-review.db');
    const first = new Store(path);
    first.saveUser({ id: 'local:anna', name: 'anna' });
    first.createReview({
      id: 'r_1',
      title: 'plan.md',
      owner: 'local:anna',
      state: 'open',
      createdAt: '2026-12-03T10:00:00.000Z',
    });

    const second = new Store(path);

    expect(second.getReview('r_1')?.title).toBe('plan.md');
    first.close();
    second.close();
  });

  it('refuses a store that a newer server wrote', () => {
    const path = join(dir, 'doc-review.db');
    const db = new DatabaseSync(path);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
    db.close();

    expect(() => new Store(path)).toThrow(/Run a newer doc-review-server/);
  });

  it('brings a store of schema version 1 up to the current schema, and keeps its data', () => {
    const path = join(dir, 'doc-review.db');
    new Store(path).close();
    // Undo versions 4, 3 and 2, so the file holds what a version 1 server wrote.
    const db = new DatabaseSync(path);
    db.exec(`DROP TABLE revision_images;
      DROP TABLE images;
      ALTER TABLE comments DROP COLUMN planned_change;
      ALTER TABLE anchors DROP COLUMN line_start;
      ALTER TABLE anchors DROP COLUMN line_end;
      DROP INDEX comments_by_review;
      DROP INDEX comments_by_thread;
      DROP INDEX events_deleted_comment;
      INSERT INTO users (id, name) VALUES ('local:anna', 'anna');
      PRAGMA user_version = 1;`);
    db.close();

    const store = new Store(path);

    const raw = (store as unknown as { db: DatabaseSync }).db;
    const columns = (raw.prepare('PRAGMA table_info(anchors)').all() as { name: string }[]).map(
      (column) => column.name,
    );
    expect(columns).toEqual(expect.arrayContaining(['line_start', 'line_end']));
    const commentColumns = (
      raw.prepare('PRAGMA table_info(comments)').all() as { name: string }[]
    ).map((column) => column.name);
    expect(commentColumns).toContain('planned_change');
    const tables = (
      raw.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all() as { name: string }[]
    ).map((table) => table.name);
    expect(tables).toEqual(expect.arrayContaining(['images', 'revision_images']));
    expect(raw.prepare('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(store.userName('local:anna')).toBe('anna');
    store.close();
  });

  it('keeps the original error when SQLite has already rolled back', () => {
    const store = new Store(':memory:');
    const db = (store as unknown as { db: DatabaseSync }).db;

    expect(() =>
      store.transaction(() => {
        db.exec('ROLLBACK');
        throw new Error('the real cause');
      }),
    ).toThrow('the real cause');
    expect(store.transaction(() => 1)).toBe(1);
    store.close();
  });

  it('gives the hash of the revision it names', () => {
    const store = new Store(join(dir, 'doc-review.db'));
    store.saveUser({ id: 'local:anna', name: 'anna' });
    store.createReview({
      id: 'r_1',
      title: 'plan.md',
      owner: 'local:anna',
      state: 'open',
      createdAt: '2026-12-03T10:00:00.000Z',
    });
    store.createDocument({ id: 'd_1', reviewId: 'r_1', repository: 'repo', path: 'plan.md' });
    store.createDocument({ id: 'd_2', reviewId: 'r_1', repository: 'repo', path: 'notes.md' });
    const revision = (documentId: string, number: number, sha256: string) => ({
      documentId,
      number,
      content: `${documentId} revision ${number}`,
      sha256,
      publisher: 'local:anna',
      publishedAt: '2026-12-03T10:00:00.000Z',
    });
    store.addRevision(revision('d_1', 1, 'a'.repeat(64)));
    store.addRevision(revision('d_1', 2, 'b'.repeat(64)));
    store.addRevision(revision('d_2', 1, 'c'.repeat(64)));

    expect(store.revisionHash('d_1', 1)).toBe('a'.repeat(64));
    expect(store.revisionHash('d_1', 2)).toBe('b'.repeat(64));
    expect(store.revisionHash('d_2', 1)).toBe('c'.repeat(64));
    expect(store.revisionHash('d_1', 3)).toBeUndefined();
    store.close();
  });

  describe('images', () => {
    const png = (seed: number) => ({
      sha256: String(seed).repeat(64),
      mediaType: 'image/png',
      content: new Uint8Array([0x89, 0x50, seed]),
    });

    function storeWithTwoReviews(): Store {
      const store = new Store(':memory:');
      store.saveUser({ id: 'local:anna', name: 'anna' });
      for (const id of ['r_1', 'r_2']) {
        store.createReview({
          id,
          title: 'plan.md',
          owner: 'local:anna',
          state: 'open',
          createdAt: '2026-12-03T10:00:00.000Z',
        });
        store.createDocument({ id: `d_${id}`, reviewId: id, repository: 'repo', path: 'plan.md' });
      }
      return store;
    }

    it('stores an image once, and tells whether it was new', () => {
      const store = new Store(':memory:');

      expect(store.saveImage(png(1))).toBe(true);
      expect(store.saveImage(png(1))).toBe(false);

      expect(store.hasImage(png(1).sha256)).toBe(true);
      expect(store.hasImage(png(2).sha256)).toBe(false);
      store.close();
    });

    it("gives a review's image only when a revision of that review names it", () => {
      const store = storeWithTwoReviews();
      store.saveImage(png(1));
      store.saveImage(png(2));
      store.addRevision({
        documentId: 'd_r_1',
        number: 1,
        content: '![a](a.png)',
        sha256: 'a'.repeat(64),
        publisher: 'local:anna',
        publishedAt: '2026-12-03T10:00:00.000Z',
        images: new Map([['a.png', png(1).sha256]]),
      });

      expect(store.reviewImage('r_1', png(1).sha256)).toEqual(png(1));
      expect(store.reviewImage('r_2', png(1).sha256)).toBeUndefined();
      expect(store.reviewImage('r_1', png(2).sha256)).toBeUndefined();
      expect(store.getRevision('d_r_1', 1)?.images).toEqual({ 'a.png': png(1).sha256 });
      store.close();
    });
  });

  describe('telling listeners about new events', () => {
    function storeWithReview(): Store {
      const store = new Store(':memory:');
      store.saveUser({ id: 'local:anna', name: 'anna' });
      store.createReview({
        id: 'r_1',
        title: 'plan.md',
        owner: 'local:anna',
        state: 'open',
        createdAt: '2026-12-03T10:00:00.000Z',
      });
      return store;
    }

    it('tells them once the transaction commits, with the reviews that got events', () => {
      const store = storeWithReview();
      const heard: string[][] = [];
      store.onEventsCommitted((ids) => heard.push([...ids]));

      store.transaction(() => {
        store.appendEvent('r_1', 'review.closed', {}, 'now');
        store.appendEvent('r_1', 'review.reopened', {}, 'now');
        expect(heard).toEqual([]);
      });

      expect(heard).toEqual([['r_1']]);
      store.close();
    });

    it('tells them nothing when the transaction rolls back', () => {
      const store = storeWithReview();
      const heard: string[][] = [];
      store.onEventsCommitted((ids) => heard.push([...ids]));

      expect(() =>
        store.transaction(() => {
          store.appendEvent('r_1', 'review.closed', {}, 'now');
          throw new Error('Refused.');
        }),
      ).toThrow('Refused.');

      expect(heard).toEqual([]);
      expect(store.lastSeq('r_1')).toBe(0);
      store.close();
    });
  });
});
