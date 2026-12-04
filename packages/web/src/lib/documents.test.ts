import { describe, expect, it } from 'vitest';
import type { ReviewDocument } from './api';
import { findDocument, groupByRepository, readingOrder, splitPath } from './documents';

function doc(id: string, repository: string, path: string): ReviewDocument {
  return { id, repository, path, revisions: [{ number: 1, publishedAt: '2026-12-03T10:00:00Z' }] };
}

const DOCUMENTS = [
  doc('a', 'org/server', 'docs/design.md'),
  doc('b', 'org/guides', 'docs/writing.md'),
  doc('c', 'org/server', 'README.md'),
  doc('d', 'org/guides', 'docs/testing.md'),
];

describe('groupByRepository', () => {
  it('groups documents by repository in the order each repository first appears', () => {
    expect(
      groupByRepository(DOCUMENTS).map((g) => [g.repository, g.documents.map((d) => d.id)]),
    ).toEqual([
      ['org/server', ['a', 'c']],
      ['org/guides', ['b', 'd']],
    ]);
  });
});

describe('readingOrder', () => {
  it('lists documents repository by repository, as the document list shows them', () => {
    expect(readingOrder(DOCUMENTS).map((d) => d.id)).toEqual(['a', 'c', 'b', 'd']);
  });
});

describe('findDocument', () => {
  it('finds the document with the same repository and path', () => {
    expect(findDocument(DOCUMENTS, 'org/guides', 'docs/testing.md')?.id).toBe('d');
  });

  it('finds nothing for the same path in another repository', () => {
    expect(findDocument(DOCUMENTS, 'org/server', 'docs/testing.md')).toBeUndefined();
  });
});

describe('splitPath', () => {
  it('splits a path into its file name and folder', () => {
    expect(splitPath('docs/plans/m2.md')).toEqual({ name: 'm2.md', folder: 'docs/plans' });
  });

  it('gives an empty folder for a file at the repository root', () => {
    expect(splitPath('README.md')).toEqual({ name: 'README.md', folder: '' });
  });
});
