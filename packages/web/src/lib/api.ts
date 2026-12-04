/** One revision of a document, as the review lists it. */
export interface RevisionSummary {
  number: number;
  /** When the agent published it, as an ISO 8601 time. */
  publishedAt: string;
  /** The agent's change note, when it gave one. */
  note?: string;
}

/** A document in a review, named by its repository and its path from the repository's root. */
export interface ReviewDocument {
  id: string;
  repository: string;
  path: string;
  /** Oldest first. A document always has at least one revision. */
  revisions: RevisionSummary[];
}

export interface Review {
  id: string;
  title: string;
  state: 'open' | 'closed';
  documents: ReviewDocument[];
}

export interface Revision extends RevisionSummary {
  /** The revision's text, with its line endings converted. */
  content: string;
}

/** Why a request to the server failed, worded for the reader. */
export class ApiError extends Error {
  readonly status: number | null;

  constructor(message: string, status: number | null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

/**
 * Read a JSON answer from the server. A network failure and an error status
 * both become an `ApiError` whose message the page can show as it is.
 */
async function getJson<T>(url: string, fetchFn: typeof fetch): Promise<T> {
  let response: Response;
  try {
    response = await fetchFn(url, { headers: { accept: 'application/json' } });
  } catch {
    throw new ApiError(
      'The doc-review server cannot be reached. Check that it is still running, then reload the page.',
      null,
    );
  }
  if (!response.ok) {
    throw new ApiError(await problemDetail(response), response.status);
  }
  return (await response.json()) as T;
}

/** The detail of a Problem Details answer, or a sentence about its status. */
async function problemDetail(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { detail?: unknown };
    if (typeof body.detail === 'string' && body.detail !== '') return body.detail;
  } catch {
    // The answer isn't JSON; fall through to the status.
  }
  return `The server answered with status ${response.status}.`;
}

export function fetchReview(reviewId: string, fetchFn: typeof fetch = fetch): Promise<Review> {
  return getJson<Review>(`/api/v1/reviews/${encodeURIComponent(reviewId)}`, fetchFn);
}

export function fetchRevision(
  reviewId: string,
  documentId: string,
  number: number,
  fetchFn: typeof fetch = fetch,
): Promise<Revision> {
  return getJson<Revision>(
    `/api/v1/reviews/${encodeURIComponent(reviewId)}/documents/${encodeURIComponent(documentId)}/revisions/${number}`,
    fetchFn,
  );
}
