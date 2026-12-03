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
});
