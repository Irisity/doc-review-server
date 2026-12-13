import type { ImageAddress } from '@doc-review/core';

/** One revision of a document, as the review lists it. */
export interface RevisionSummary {
  number: number;
  /** When the agent published it, as an ISO 8601 time. */
  publishedAt: string;
  /** The agent's change note, when it gave one. */
  note?: string;
}

/** The newest revision of a document that the reader marked as reviewed. */
export interface Checkpoint {
  revision: number;
  /** When the reader clicked Mark as reviewed, as an ISO 8601 time. */
  reviewedAt: string;
}

/** A document in a review, named by its repository and its path from the repository's root. */
export interface ReviewDocument {
  id: string;
  repository: string;
  path: string;
  /** Oldest first. A document always has at least one revision. */
  revisions: RevisionSummary[];
  /** The reader's checkpoint, when the reader has marked a revision as reviewed. */
  checkpoint?: Checkpoint;
}

export interface Review {
  id: string;
  title: string;
  state: 'open' | 'closed';
  /** The review's author. A browser whose person has this id is an owner browser. */
  owner: { id: string; name: string };
  /** When the author last clicked Update the docs, absent before the first click. */
  updateRequestedAt?: string;
  documents: ReviewDocument[];
}

export interface Revision extends RevisionSummary {
  /** The revision's text, with its line endings converted. */
  content: string;
  /** The `sha256` of the image that each image path names, by path as the document writes it. */
  images: Record<string, string>;
}

/**
 * The address of each image of a revision of the review, by its path as the
 * document writes it, or undefined for a path that names no uploaded image.
 */
export function imageAddresses(
  reviewId: string,
  images: Readonly<Record<string, string>>,
): ImageAddress {
  return (src) =>
    Object.hasOwn(images, src)
      ? `/api/v1/reviews/${encodeURIComponent(reviewId)}/images/${encodeURIComponent(images[src])}`
      : undefined;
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
  const response = await send(url, { headers: { accept: 'application/json' } }, fetchFn);
  return (await response.json()) as T;
}

/**
 * Send a change to the server with a JSON body. The server refuses a write
 * without a JSON body, so every method sends one, `DELETE` included. Returns
 * the answer's JSON, or null when the answer has no body.
 */
async function sendJson<T>(
  method: 'POST' | 'PATCH' | 'DELETE',
  url: string,
  body: object,
  fetchFn: typeof fetch,
): Promise<T | null> {
  const response = await send(
    url,
    {
      method,
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
    fetchFn,
  );
  const text = await response.text();
  return text === '' ? null : (JSON.parse(text) as T);
}

/** Make a request, and turn a network failure or an error status into an `ApiError`. */
async function send(url: string, init: RequestInit, fetchFn: typeof fetch): Promise<Response> {
  let response: Response;
  try {
    response = await fetchFn(url, init);
  } catch {
    throw new ApiError(
      'The doc-review server cannot be reached. Check that it is still running, then reload the page.',
      null,
    );
  }
  if (!response.ok) {
    throw new ApiError(await problemDetail(response), response.status);
  }
  return response;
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
  // A server not yet restarted after `npm run build` sends no images.
  return getJson<Revision>(
    `/api/v1/reviews/${encodeURIComponent(reviewId)}/documents/${encodeURIComponent(documentId)}/revisions/${number}`,
    fetchFn,
  ).then((revision) => ({ ...revision, images: revision.images ?? {} }));
}

/** The person this browser signs in as. */
export interface Me {
  id: string;
  name: string;
}

/** Who wrote a comment: a person in a browser, or the agent through the tool. */
export interface CommentAuthor {
  id: string;
  name: string;
  kind: 'human' | 'agent';
}

/** Where a thread sits on one revision of its document. */
export interface CommentAnchor {
  revision: number;
  /**
   * `placed` when the comment is on the words it was made on, `moved` when
   * those words changed, and `orphaned` when the text is gone.
   */
  status: 'placed' | 'moved' | 'orphaned';
  quote: string;
  prefix: string;
  suffix: string;
  /** Where the quote starts in the server's rendered text, which holds diagram code. */
  start?: number;
  end?: number;
  lines?: { start: number; end: number };
  /** For a comment on a diagram, which diagram, counted from 0 in source order. */
  diagramIndex?: number;
}

/** A comment or a reply. */
export interface CommentEntry {
  id: string;
  author: CommentAuthor;
  body: string;
  sentToAgent: boolean;
  /** Set on the agent's replies that plan a change for the next update. */
  plannedChange?: boolean;
  createdAt: string;
  updatedAt: string;
}

/** A root comment with its replies. */
export interface CommentThread extends CommentEntry {
  documentId: string;
  state: 'open' | 'resolved';
  resolvedBy?: CommentAuthor;
  /**
   * The sequence number of the newest event in the thread that the agent has
   * yet to answer, or undefined when the thread waits for nothing from it.
   */
  awaitingAgent?: number;
  /** One anchor per revision the thread was anchored on, oldest first. */
  anchors: CommentAnchor[];
  /** Oldest first. */
  replies: CommentEntry[];
}

/** What a new thread is anchored to, in the browser's text of the revision in view. */
export interface NewAnchor {
  quote: string;
  prefix: string;
  suffix: string;
  /** Where the quote starts in the browser's visible text. The server takes it as a hint. */
  offset: number;
  diagramIndex?: number;
}

export interface NewThread {
  documentId: string;
  revision: number;
  body: string;
  sentToAgent: boolean;
  anchor: NewAnchor;
}

export function fetchMe(fetchFn: typeof fetch = fetch): Promise<Me> {
  return getJson<Me>('/api/v1/me', fetchFn);
}

export async function fetchComments(
  reviewId: string,
  fetchFn: typeof fetch = fetch,
): Promise<CommentThread[]> {
  const { threads } = await getJson<{ threads: CommentThread[] }>(
    `/api/v1/reviews/${encodeURIComponent(reviewId)}/comments`,
    fetchFn,
  );
  return threads;
}

/** Start a thread, and give the id of its root comment. */
export async function createThread(
  reviewId: string,
  thread: NewThread,
  fetchFn: typeof fetch = fetch,
): Promise<string | null> {
  const created = await sendJson<{ id: string }>(
    'POST',
    `/api/v1/reviews/${encodeURIComponent(reviewId)}/comments`,
    thread,
    fetchFn,
  );
  return created?.id ?? null;
}

export async function postReply(
  threadId: string,
  reply: { body: string; sentToAgent: boolean },
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  await sendJson('POST', `${commentUrl(threadId)}/replies`, reply, fetchFn);
}

export async function editComment(
  commentId: string,
  body: string,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  await sendJson('PATCH', commentUrl(commentId), { body }, fetchFn);
}

export async function deleteComment(
  commentId: string,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  await sendJson('DELETE', commentUrl(commentId), {}, fetchFn);
}

export async function setThreadState(
  threadId: string,
  state: 'open' | 'resolved',
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  const action = state === 'resolved' ? 'resolve' : 'reopen';
  await sendJson('POST', `${commentUrl(threadId)}/${action}`, {}, fetchFn);
}

/** Close the review, so it stays readable but takes no comments. Closing a closed review changes nothing. */
export async function closeReview(reviewId: string, fetchFn: typeof fetch = fetch): Promise<void> {
  await sendJson('POST', `${reviewUrl(reviewId)}/close`, {}, fetchFn);
}

/**
 * Ask the agent to make the changes it planned and publish them, as
 * **Update the docs** does. Only an owner browser may ask, on an open review.
 */
export async function requestUpdate(
  reviewId: string,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  await sendJson('POST', `${reviewUrl(reviewId)}/publish-requests`, {}, fetchFn);
}

/**
 * Mark a revision of a document as reviewed, as **Mark as reviewed** does.
 * The checkpoint only moves forward, so an older revision changes nothing.
 */
export async function markReviewed(
  reviewId: string,
  documentId: string,
  revision: number,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  await sendJson(
    'POST',
    `${reviewUrl(reviewId)}/documents/${encodeURIComponent(documentId)}/checkpoint`,
    { revision },
    fetchFn,
  );
}

/** The address of the review's event stream, which an `EventSource` reads. */
export function reviewEventsUrl(reviewId: string): string {
  return `${reviewUrl(reviewId)}/events`;
}

function reviewUrl(reviewId: string): string {
  return `/api/v1/reviews/${encodeURIComponent(reviewId)}`;
}

function commentUrl(commentId: string): string {
  return `/api/v1/comments/${encodeURIComponent(commentId)}`;
}
