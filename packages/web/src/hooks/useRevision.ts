import { useEffect, useState } from 'react';
import { ApiError, fetchRevision, type Revision } from '../lib/api';

/**
 * The answer to the latest request for a revision. `key` names the revision
 * asked for, so an answer for another revision counts as still loading.
 */
export type LoadedRevision = { key: string } & (
  | { state: 'ready'; value: Revision }
  | { state: 'failed'; error: string }
);

/** Revisions the page has asked for, by `<review id>:<document id>:<number>`. A revision never changes. */
export type RevisionCache = Map<string, Promise<Revision>>;

/**
 * Load revision `number` of a document, or nothing while any of the three is
 * missing. Each revision loads once per cache, so switching between a
 * revision and a diff that shows it loads nothing again.
 */
export function useRevision(
  reviewId: string | undefined,
  documentId: string | undefined,
  number: number | undefined,
  fetchFn: typeof fetch,
  cache: RevisionCache,
): LoadedRevision | null {
  const key =
    reviewId && documentId && number !== undefined
      ? `${reviewId}:${documentId}:${number}`
      : undefined;
  const [loaded, setLoaded] = useState<LoadedRevision | null>(null);

  useEffect(() => {
    if (!key || !reviewId || !documentId || number === undefined) return;
    let cancelled = false;
    let request = cache.get(key);
    if (!request) {
      request = fetchRevision(reviewId, documentId, number, fetchFn);
      cache.set(key, request);
      // A failed request may work later, such as after the server restarts.
      request.catch(() => cache.delete(key));
    }
    request.then(
      (value) => !cancelled && setLoaded({ key, state: 'ready', value }),
      (error: unknown) =>
        !cancelled &&
        setLoaded({
          key,
          state: 'failed',
          error:
            error instanceof ApiError && error.status === 404
              ? `This document has no revision ${number}.`
              : error instanceof Error
                ? error.message
                : String(error),
        }),
    );
    return () => {
      cancelled = true;
    };
    // The key names the document and the revision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, reviewId, fetchFn, cache]);

  return loaded?.key === key ? loaded : null;
}
