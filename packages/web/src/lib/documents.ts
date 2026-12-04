import type { ReviewDocument } from './api';

/** The documents of one repository, in the order the review lists them. */
export interface RepositoryGroup {
  repository: string;
  documents: ReviewDocument[];
}

/**
 * Group a review's documents by repository. Repositories keep the order in
 * which their first document appears, and documents keep the review's order
 * within their repository.
 */
export function groupByRepository(documents: readonly ReviewDocument[]): RepositoryGroup[] {
  const groups = new Map<string, ReviewDocument[]>();
  for (const document of documents) {
    const group = groups.get(document.repository);
    if (group) group.push(document);
    else groups.set(document.repository, [document]);
  }
  return [...groups].map(([repository, docs]) => ({ repository, documents: docs }));
}

/** The documents in the order the document list shows them. */
export function readingOrder(documents: readonly ReviewDocument[]): ReviewDocument[] {
  return groupByRepository(documents).flatMap((group) => group.documents);
}

/**
 * The document a link opens: the one in the same repository with exactly
 * this path from the repository's root, or undefined when the review holds
 * none.
 */
export function findDocument(
  documents: readonly ReviewDocument[],
  repository: string,
  path: string,
): ReviewDocument | undefined {
  return documents.find((d) => d.repository === repository && d.path === path);
}

/** A path's file name and its folder, such as `design.md` and `docs`. */
export function splitPath(path: string): { name: string; folder: string } {
  const slash = path.lastIndexOf('/');
  return slash < 0
    ? { name: path, folder: '' }
    : { name: path.slice(slash + 1), folder: path.slice(0, slash) };
}
