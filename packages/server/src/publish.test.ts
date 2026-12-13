import { createHash } from 'node:crypto';
import { formatFor } from '@doc-review/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { User } from './user';
import {
  MAX_REVISION_BYTES,
  publish,
  PublishError,
  type PublishFile,
  type PublishRequest,
} from './publish';
import { Anchoring } from './anchors';
import { Store } from './store';

const author: User = { id: 'local:anna', name: 'anna' };
const other: User = { id: 'local:bo', name: 'bo' };

let store: Store;
let clock: number;
let ids: number;

beforeEach(() => {
  store = new Store(':memory:');
  clock = Date.parse('2026-12-03T10:00:00Z');
  ids = 0;
});

afterEach(() => {
  store.close();
});

/** Publish with a clock that moves one minute per call, so each review is newer than the last. */
function run(request: Partial<PublishRequest> & { files: PublishFile[] }, user: User = author) {
  clock += 60_000;
  return publish(
    {
      store,
      formatFor,
      now: () => new Date(clock),
      newId: (prefix) => `${prefix}_${++ids}`,
      sha256: (text) => createHash('sha256').update(text).digest('hex'),
      anchoring: new Anchoring(store, formatFor),
    },
    user,
    { newReview: false, ...request },
  );
}

function file(path: string, content: string, repository = 'Irisity/irisplus-ent'): PublishFile {
  return { repository, path, content };
}

describe('publish', () => {
  it('creates a review named after the first file when no review holds the files', () => {
    const result = run({ files: [file('docs/plan.md', '# Plan\n'), file('docs/other.md', 'x\n')] });

    expect(result.created).toBe(true);
    expect(result.review).toMatchObject({ title: 'plan.md', owner: author.id, state: 'open' });
    expect(result.files.map((f) => [f.path, f.revision, f.skipped])).toEqual([
      ['docs/plan.md', 1, false],
      ['docs/other.md', 1, false],
    ]);
  });

  it('adds a revision to the newest review that holds any of the files', () => {
    const older = run({ files: [file('docs/plan.md', 'one\n')] }).review;
    const newer = run({ files: [file('docs/plan.md', 'one\n')], newReview: true }).review;

    const result = run({ files: [file('docs/new.md', 'new\n'), file('docs/plan.md', 'two\n')] });

    expect(newer.id).not.toBe(older.id);
    expect(result.created).toBe(false);
    expect(result.review.id).toBe(newer.id);
    expect(result.files.map((f) => [f.path, f.revision])).toEqual([
      ['docs/new.md', 1],
      ['docs/plan.md', 2],
    ]);
  });

  it("does not continue another author's review that holds the same file", () => {
    const theirs = run({ files: [file('docs/plan.md', 'one\n')] }, other).review;

    const mine = run({ files: [file('docs/plan.md', 'one\n')] });

    expect(mine.created).toBe(true);
    expect(mine.review.id).not.toBe(theirs.id);
  });

  it('tells the same path in two repositories apart', () => {
    const first = run({ files: [file('README.md', 'a\n', 'Irisity/go-common')] }).review;

    const second = run({ files: [file('README.md', 'a\n', 'Irisity/rnd-workflow')] });

    expect(second.created).toBe(true);
    expect(second.review.id).not.toBe(first.id);
  });

  it('starts a fresh review with newReview even when one holds the files', () => {
    const first = run({ files: [file('docs/plan.md', 'one\n')] }).review;

    const result = run({ files: [file('docs/plan.md', 'one\n')], newReview: true });

    expect(result.created).toBe(true);
    expect(result.review.id).not.toBe(first.id);
    expect(result.files[0]).toMatchObject({ revision: 1, skipped: false });
  });

  it('publishes to the named review', () => {
    const named = run({ files: [file('docs/a.md', 'a\n')] }).review;
    run({ files: [file('docs/b.md', 'b\n')], newReview: true });

    const result = run({ files: [file('docs/b.md', 'b\n')], reviewId: named.id });

    expect(result.review.id).toBe(named.id);
    expect(result.files[0]).toMatchObject({ path: 'docs/b.md', revision: 1, skipped: false });
  });

  it('refuses a named review that belongs to another author', () => {
    const theirs = run({ files: [file('docs/a.md', 'a\n')] }, other).review;

    expect(() => run({ files: [file('docs/a.md', 'a\n')], reviewId: theirs.id })).toThrow(
      expect.objectContaining({ kind: 'review-not-found' }),
    );
  });

  it('keeps the store usable after a refused publish', () => {
    const theirs = run({ files: [file('a.md', 'a')] }, other).review;

    expect(() => run({ reviewId: theirs.id, files: [file('a.md', 'a')] })).toThrow(PublishError);
    const result = run({ files: [file('b.md', 'b')] });

    expect(result.files[0]?.revision).toBe(1);
  });

  it('skips a file that matches its latest revision, and writes no event for it', () => {
    const { review } = run({ files: [file('docs/plan.md', 'one\n'), file('docs/b.md', 'b\n')] });
    const before = store.eventsAfter(review.id, 0).length;

    const result = run({ files: [file('docs/plan.md', 'one\n'), file('docs/b.md', 'b2\n')] });

    expect(result.files.map((f) => [f.path, f.revision, f.skipped])).toEqual([
      ['docs/plan.md', 1, true],
      ['docs/b.md', 2, false],
    ]);
    const events = store.eventsAfter(review.id, 0).slice(before);
    expect(events.map((e) => [e.type, e.payload.document])).toEqual([
      ['revision.published', 'docs/b.md'],
    ]);
  });

  it('compares content after converting line endings', () => {
    run({ files: [file('docs/plan.md', 'one\ntwo\n')] });

    const result = run({ files: [file('docs/plan.md', 'one\r\ntwo\r\n')] });

    expect(result.files[0]).toMatchObject({ revision: 1, skipped: true });
  });

  it('stores the converted text', () => {
    const { files } = run({ files: [file('docs/plan.md', 'one\r\ntwo\r\n')] });

    expect(store.getRevision(files[0].documentId, 1)?.content).toBe('one\ntwo\n');
  });

  it('reopens a closed review even when every file is unchanged', () => {
    const { review } = run({ files: [file('docs/plan.md', 'one\n')] });
    store.setReviewState(review.id, 'closed');
    const before = store.eventsAfter(review.id, 0).length;

    const result = run({ files: [file('docs/plan.md', 'one\n')] });

    expect(result.reopened).toBe(true);
    expect(store.getReview(review.id)?.state).toBe('open');
    const events = store.eventsAfter(review.id, 0).slice(before);
    expect(events.map((e) => e.type)).toEqual(['review.reopened']);
  });

  it('records the note on the revision and on its event', () => {
    const { review, files } = run({ files: [file('docs/plan.md', 'one\n')], note: 'First draft' });

    expect(store.getRevision(files[0].documentId, 1)?.note).toBe('First draft');
    expect(store.eventsAfter(review.id, 0)[0].payload).toEqual({
      repository: 'Irisity/irisplus-ent',
      document: 'docs/plan.md',
      documentId: files[0].documentId,
      revision: 1,
      note: 'First draft',
    });
  });

  it('refuses a revision over 2 MB and stores nothing', () => {
    const large = 'a'.repeat(MAX_REVISION_BYTES + 1);

    let error: unknown;
    try {
      run({ files: [file('docs/ok.md', 'ok\n'), file('docs/large.md', large)] });
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(PublishError);
    expect(error).toMatchObject({ kind: 'revision-too-large', fileIndex: 1 });
    expect(store.findNewestReview(author.id, [file('docs/ok.md', '')])).toBeUndefined();
  });

  it('accepts a revision of exactly 2 MB', () => {
    const result = run({ files: [file('docs/large.md', 'a'.repeat(MAX_REVISION_BYTES))] });

    expect(result.files.map((f) => [f.path, f.revision])).toEqual([['docs/large.md', 1]]);
  });

  it('counts the limit in UTF-8 bytes, not characters', () => {
    // Each "ä" takes two bytes, so this text is under the limit in
    // characters and over it in bytes.
    const large = 'ä'.repeat(MAX_REVISION_BYTES / 2 + 1);

    expect(() => run({ files: [file('docs/large.md', large)] })).toThrow(PublishError);
  });

  describe('images', () => {
    const shaA = 'a'.repeat(64);
    const shaB = 'b'.repeat(64);

    beforeEach(() => {
      for (const sha256 of [shaA, shaB]) {
        store.saveImage({ sha256, mediaType: 'image/png', content: new Uint8Array([1]) });
      }
    });

    function withImages(path: string, content: string, images: [string, string][]): PublishFile {
      return { ...file(path, content), images: new Map(images) };
    }

    it('records the image that each path of the new revision names', () => {
      const result = run({
        files: [withImages('docs/plan.md', '![a](a.png)\n', [['a.png', shaA]])],
      });

      expect(store.getRevision(result.files[0].documentId, 1)?.images).toEqual({ 'a.png': shaA });
    });

    it('adds a revision when only an image changed, so the page shows the new image', () => {
      run({ files: [withImages('docs/plan.md', '![a](a.png)\n', [['a.png', shaA]])] });

      const result = run({
        files: [withImages('docs/plan.md', '![a](a.png)\n', [['a.png', shaB]])],
      });

      expect(result.files.map((f) => [f.revision, f.skipped])).toEqual([[2, false]]);
      expect(store.getRevision(result.files[0].documentId, 2)?.images).toEqual({ 'a.png': shaB });
    });

    it('skips a file whose text and images both match its latest revision', () => {
      run({ files: [withImages('docs/plan.md', '![a](a.png)\n', [['a.png', shaA]])] });

      const result = run({
        files: [withImages('docs/plan.md', '![a](a.png)\n', [['a.png', shaA]])],
      });

      expect(result.files.map((f) => [f.revision, f.skipped])).toEqual([[1, true]]);
    });

    it('refuses an image that names no uploaded image, and stores nothing', () => {
      const unknown = 'c'.repeat(64);
      let error: unknown;
      try {
        run({
          files: [
            file('docs/ok.md', 'ok\n'),
            withImages('docs/plan.md', '![a](a.png)\n', [['a.png', unknown]]),
          ],
        });
      } catch (caught) {
        error = caught;
      }

      expect(error).toMatchObject({ kind: 'unknown-image', fileIndex: 1, imagePath: 'a.png' });
      expect(store.findNewestReview(author.id, [file('docs/ok.md', '')])).toBeUndefined();
    });
  });
});
