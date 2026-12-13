import type { AnchorHint, FormatPlugin } from '@doc-review/core';
import type { CommentRecord } from './comments';
import type { User } from './user';

/** The largest revision the server accepts, in UTF-8 bytes after line-ending conversion. */
export const MAX_REVISION_BYTES = 2 * 1024 * 1024;

export type ReviewState = 'open' | 'closed';

export interface ReviewRecord {
  id: string;
  title: string;
  owner: string;
  state: ReviewState;
  createdAt: string;
}

/** A document's name within a review: its repository and its path from the repository's root. */
export interface DocumentName {
  repository: string;
  path: string;
}

export interface DocumentRecord extends DocumentName {
  id: string;
  reviewId: string;
}

/** A revision to store, before the store gives it a row. */
export interface NewRevision {
  documentId: string;
  number: number;
  content: string;
  sha256: string;
  publisher: string;
  publishedAt: string;
  note?: string;
  /**
   * The image that each image path of the revision names, by path as the
   * document writes it. Without it, the revision names no image.
   */
  images?: ReadonlyMap<string, string>;
}

/**
 * The storage that publishing needs. The store implements it, and the
 * publish rules below never touch SQLite themselves.
 */
export interface PublishStore {
  /**
   * Run `work` in one transaction, so two publishes can't interleave. `work`
   * must be synchronous, because the transaction commits as soon as it
   * returns. It must not call `transaction` again, because SQLite can't nest
   * transactions.
   */
  transaction<T>(work: () => T): T;
  saveUser(user: User): void;
  getReview(id: string): ReviewRecord | undefined;
  /**
   * The newest review that `owner` owns and that holds any of `names`, by
   * creation time.
   */
  findNewestReview(owner: string, names: DocumentName[]): ReviewRecord | undefined;
  createReview(review: ReviewRecord): void;
  setReviewState(id: string, state: ReviewState): void;
  setReviewTitle(id: string, title: string): void;
  findDocument(reviewId: string, name: DocumentName): DocumentRecord | undefined;
  createDocument(document: DocumentRecord): void;
  /** The number and hash of the document's latest revision, or undefined when it has none. */
  latestRevision(documentId: string): { number: number; sha256: string } | undefined;
  addRevision(revision: NewRevision): void;
  /** The image that each path of a revision names, by path. */
  revisionImages(documentId: string, number: number): ReadonlyMap<string, string>;
  /** Whether the store holds the image named `sha256`. */
  hasImage(sha256: string): boolean;
  /** Append an event to the review's log, and return its sequence number. */
  appendEvent(reviewId: string, type: string, payload: object, at: string): number;
  getComment(id: string): CommentRecord | undefined;
  /** The ids of the document's open root comments, in the order they were written. */
  openRootComments(documentId: string): string[];
}

/** What publishing needs from anchoring: carrying comments to a new revision. */
export interface PublishAnchoring {
  /**
   * Anchor each of the given root comments on a document's new revision, with
   * the agent's hints keyed by comment id, and store the anchors.
   */
  anchorAll(
    commentIds: readonly string[],
    documentId: string,
    number: number,
    hints: ReadonlyMap<string, AnchorHint>,
  ): void;
}

export interface PublishFile extends DocumentName {
  content: string;
  /**
   * The `sha256` of the uploaded image that each image path names, by path as
   * the document writes it. Each must name an image the store holds. Without
   * it, the file names no image.
   */
  images?: ReadonlyMap<string, string>;
}

export interface PublishRequest {
  /** The review to publish to. Without it, publishing finds the review that holds the files. */
  reviewId?: string;
  /** Start a fresh review even when one already holds the files. */
  newReview: boolean;
  /** The review's title. It names a new review, and renames an existing one. */
  title?: string;
  note?: string;
  files: PublishFile[];
  /**
   * The agent's re-anchoring hints, keyed by root comment id. Each id must
   * name a root comment of the review. A hint for a resolved thread, or for a
   * document this publish leaves unchanged, has nothing to do and is ignored.
   */
  anchors?: ReadonlyMap<string, AnchorHint>;
}

export interface PublishedFile extends DocumentName {
  documentId: string;
  /** The new revision's number, or for a skipped file the latest revision's number. */
  revision: number;
  /** True when the file matched its latest revision, so no revision was added. */
  skipped: boolean;
}

export interface PublishResult {
  review: ReviewRecord;
  created: boolean;
  reopened: boolean;
  files: PublishedFile[];
}

/** Why a publish was refused. The HTTP layer turns each kind into a status. */
export class PublishError extends Error {
  readonly kind: 'review-not-found' | 'revision-too-large' | 'unknown-comment' | 'unknown-image';
  /** For `revision-too-large` and `unknown-image`, the index of the file in the request. */
  readonly fileIndex?: number;
  /** For `unknown-comment`, the hint's comment id. */
  readonly commentId?: string;
  /** For `unknown-image`, the image path whose `sha256` names no stored image. */
  readonly imagePath?: string;

  constructor(
    kind: PublishError['kind'],
    message: string,
    at?: { fileIndex?: number; commentId?: string; imagePath?: string },
  ) {
    super(message);
    this.kind = kind;
    this.fileIndex = at?.fileIndex;
    this.commentId = at?.commentId;
    this.imagePath = at?.imagePath;
  }
}

export interface PublishDependencies {
  store: PublishStore;
  /** The format of the document at a path, which converts its text. */
  formatFor: (path: string) => FormatPlugin;
  now: () => Date;
  newId: (prefix: 'r' | 'd') => string;
  sha256: (text: string) => string;
  anchoring: PublishAnchoring;
}

const encoder = new TextEncoder();
const NO_IMAGES: ReadonlyMap<string, string> = new Map();

/**
 * Publish files as new revisions, as the design's agent workflow describes.
 *
 * - With `reviewId`, the files go to that review. It must be a review that
 *   `user` owns.
 * - Without it, the files go to the newest review of `user` that holds any
 *   of them. Only when none does, or when `newReview` is set, does
 *   publishing create a review.
 * - A new review takes `title`, or else the first file's name. An existing
 *   review that gets a `title` takes it as its new title.
 * - A file whose converted content and images match its document's latest
 *   revision get no new revision.
 * - Every image a file names must be one the store holds.
 * - Publishing to a closed review reopens it, even when every file is
 *   unchanged.
 * - Each new revision gets an anchor for every open root comment on its
 *   document, with the agent's hints.
 *
 * The caller must pass at least one file, and no two files with the same
 * repository and path. Neither is checked here.
 */
export function publish(
  deps: PublishDependencies,
  user: User,
  request: PublishRequest,
): PublishResult {
  const { store, formatFor } = deps;
  const files = request.files.map((file, index) => {
    const content = formatFor(file.path).normalize(file.content);
    if (encoder.encode(content).length > MAX_REVISION_BYTES) {
      throw new PublishError(
        'revision-too-large',
        `${file.path} in ${file.repository} is larger than ${MAX_REVISION_BYTES / 1024 / 1024} MB.`,
        { fileIndex: index },
      );
    }
    return { ...file, content, sha256: deps.sha256(content), images: file.images ?? NO_IMAGES };
  });

  return store.transaction(() => {
    const at = deps.now().toISOString();
    files.forEach((file, index) => {
      for (const [path, sha256] of file.images) {
        if (!store.hasImage(sha256)) {
          throw new PublishError(
            'unknown-image',
            `The image ${path} in ${file.path} names no uploaded image.`,
            { fileIndex: index, imagePath: path },
          );
        }
      }
    });
    store.saveUser(user);

    let review: ReviewRecord | undefined;
    if (request.reviewId !== undefined) {
      review = store.getReview(request.reviewId);
      if (!review || review.owner !== user.id) {
        throw new PublishError('review-not-found', `No review ${request.reviewId} exists.`);
      }
    } else if (!request.newReview) {
      review = store.findNewestReview(user.id, files);
    }

    let created = false;
    if (!review) {
      review = {
        id: deps.newId('r'),
        title: request.title ?? baseName(files[0].path),
        owner: user.id,
        state: 'open',
        createdAt: at,
      };
      store.createReview(review);
      created = true;
    } else if (request.title !== undefined && request.title !== review.title) {
      store.setReviewTitle(review.id, request.title);
      review = { ...review, title: request.title };
    }

    // Every hint must name a root comment of this review, checked before
    // anything is stored, so a mistyped id publishes nothing.
    const hints = request.anchors ?? new Map<string, AnchorHint>();
    for (const commentId of hints.keys()) {
      const comment = created ? undefined : store.getComment(commentId);
      if (!comment || comment.reviewId !== review.id || comment.threadId !== null) {
        throw new PublishError(
          'unknown-comment',
          `The review has no thread ${commentId} to give a hint for.`,
          { commentId },
        );
      }
    }

    let reopened = false;
    if (review.state === 'closed') {
      store.setReviewState(review.id, 'open');
      review = { ...review, state: 'open' };
      store.appendEvent(review.id, 'review.reopened', {}, at);
      reopened = true;
    }

    const published: PublishedFile[] = [];
    for (const file of files) {
      const name = { repository: file.repository, path: file.path };
      let document = store.findDocument(review.id, name);
      if (!document) {
        document = { id: deps.newId('d'), reviewId: review.id, ...name };
        store.createDocument(document);
      }
      const latest = store.latestRevision(document.id);
      if (
        latest &&
        latest.sha256 === file.sha256 &&
        sameImages(store.revisionImages(document.id, latest.number), file.images)
      ) {
        published.push({
          ...name,
          documentId: document.id,
          revision: latest.number,
          skipped: true,
        });
        continue;
      }
      const number = (latest?.number ?? 0) + 1;
      store.addRevision({
        documentId: document.id,
        number,
        content: file.content,
        sha256: file.sha256,
        publisher: user.id,
        publishedAt: at,
        note: request.note,
        images: file.images,
      });
      deps.anchoring.anchorAll(store.openRootComments(document.id), document.id, number, hints);
      store.appendEvent(
        review.id,
        'revision.published',
        {
          repository: name.repository,
          document: name.path,
          documentId: document.id,
          revision: number,
          ...(request.note !== undefined && { note: request.note }),
        },
        at,
      );
      published.push({ ...name, documentId: document.id, revision: number, skipped: false });
    }

    return { review, created, reopened, files: published };
  });
}

function sameImages(a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean {
  if (a.size !== b.size) return false;
  for (const [path, sha256] of a) if (b.get(path) !== sha256) return false;
  return true;
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}
