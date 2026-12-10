import { MAX_COMMENT_BYTES, type Selection } from '@doc-review/core';
import type { AnchorRecord, AnchorStore, Anchoring } from './anchors';
import type { DocumentRecord, ReviewRecord } from './publish';
import type { User } from './user';

/** Whether a person wrote a comment in a browser, or the agent wrote it with the tool. */
export type AuthorKind = 'human' | 'agent';

export type ThreadState = 'open' | 'resolved';

/** One comment or reply, as the store keeps it. */
export interface CommentRecord {
  id: string;
  reviewId: string;
  documentId: string;
  /** The thread's root comment, or null for a root. */
  threadId: string | null;
  /** The writer's user id. */
  author: string;
  authorKind: AuthorKind;
  body: string;
  sentToAgent: boolean;
  /** For an agent's reply, the sequence number of the event it answered. */
  answersSeq: number | null;
  /** Whether an agent's reply plans a change that lands at the next update. */
  plannedChange: boolean;
  /** A root's thread state. A reply's state is always `open`. */
  state: ThreadState;
  /** Who resolved a resolved thread. */
  resolvedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Who sends a request: a user, and whether they act in a browser or as the agent. */
export interface Actor {
  user: User;
  kind: AuthorKind;
}

/** An event in the review's log, as `reply` checks the one it answers. */
export interface LoggedEvent {
  type: string;
  payload: Record<string, unknown>;
}

/** The storage that comments need, beyond what anchoring needs. */
export interface CommentStore extends AnchorStore {
  /** `work` must be synchronous, and must not call `transaction` again. */
  transaction<T>(work: () => T): T;
  saveUser(user: User): void;
  userName(id: string): string | undefined;
  getReview(id: string): ReviewRecord | undefined;
  getDocument(reviewId: string, documentId: string): DocumentRecord | undefined;
  getComment(id: string): CommentRecord | undefined;
  insertComment(comment: CommentRecord): void;
  updateCommentBody(id: string, body: string, at: string): void;
  setThreadState(id: string, state: ThreadState, by: Actor | null, at: string): void;
  /** Delete a comment. Deleting a root deletes its replies and anchors too. */
  deleteComment(id: string): void;
  /** Whether anyone replied in the comment's thread after the comment. */
  hasLaterReply(comment: CommentRecord): boolean;
  appendEvent(reviewId: string, type: string, payload: object, at: string): number;
  getEvent(reviewId: string, seq: number): LoggedEvent | undefined;
  /** Whether the log records that someone deleted the comment. */
  wasDeleted(commentId: string): boolean;
}

/** Why a comment request was refused. The HTTP layer turns each kind into a status. */
export class CommentError extends Error {
  readonly kind:
    | 'review-not-found'
    | 'comment-not-found'
    | 'comment-deleted'
    | 'review-closed'
    | 'forbidden'
    | 'replied'
    | 'too-large'
    | 'invalid';
  /** For `invalid`, the request parameter at fault, such as `anchor.quote`. */
  readonly param?: string;

  constructor(kind: CommentError['kind'], message: string, param?: string) {
    super(message);
    this.kind = kind;
    this.param = param;
  }
}

export interface CommentDependencies {
  store: CommentStore;
  anchoring: Anchoring;
  now: () => Date;
  newId: () => string;
}

export interface NewRootComment {
  documentId: string;
  /** The number of the revision the reviewer read. */
  revision: number;
  body: string;
  sentToAgent: boolean;
  selection: Selection;
}

export interface NewReply {
  body: string;
  /** For a person's reply, whether it goes to the agent. The agent's own replies never do. */
  sentToAgent: boolean;
  /** For the agent's reply, the sequence number of the latest event it read for the thread. */
  seq?: number;
  /** For the agent's reply, whether it plans a change that lands at the next update. */
  plannedChange?: boolean;
}

const encoder = new TextEncoder();

/**
 * The comment rules of the design's Anchoring, Which comments reach the
 * agent and Sign-in and identity sections. Each method runs in one
 * transaction and writes the event its change causes.
 */
export class Comments {
  private readonly deps: CommentDependencies;

  constructor(deps: CommentDependencies) {
    this.deps = deps;
  }

  /**
   * Start a thread on the text a reviewer selected. A comment on an older
   * revision is carried forward to the latest revision before its event is
   * written, so the event's lines refer to the latest revision.
   *
   * Only a person in a browser starts a thread.
   */
  createRoot(actor: Actor, reviewId: string, request: NewRootComment): CommentRecord {
    const { store, anchoring } = this.deps;
    checkBody(request.body);
    return store.transaction(() => {
      const review = this.openReview(reviewId);
      if (actor.kind === 'agent') {
        throw new CommentError('forbidden', 'The agent replies to threads and starts none.');
      }
      const document = store.getDocument(review.id, request.documentId);
      if (!document) {
        throw new CommentError('invalid', 'The review holds no such document.', 'documentId');
      }
      if (store.revisionContent(document.id, request.revision) === undefined) {
        throw new CommentError('invalid', 'The document has no such revision.', 'revision');
      }
      const placed = anchoring.place(document.id, request.revision, request.selection);
      if (!placed) {
        throw new CommentError(
          'invalid',
          'The revision holds no such text. Reload the page and select the text again.',
          'anchor.quote',
        );
      }
      const at = this.now();
      store.saveUser(actor.user);
      const comment: CommentRecord = {
        id: this.deps.newId(),
        reviewId: review.id,
        documentId: document.id,
        threadId: null,
        author: actor.user.id,
        authorKind: actor.kind,
        body: request.body,
        sentToAgent: request.sentToAgent,
        answersSeq: null,
        plannedChange: false,
        state: 'open',
        resolvedBy: null,
        createdAt: at,
        updatedAt: at,
      };
      store.insertComment(comment);
      store.insertAnchor(document.id, { ...placed, commentId: comment.id });
      const latest = anchoring.carryForward(comment.id, document.id);
      this.event('comment.created', document, comment, latest, at);
      return comment;
    });
  }

  /**
   * Reply in the thread that holds `commentId`.
   *
   * - The agent must give the sequence number of an event about that thread,
   *   and its reply never goes to the agent.
   * - A person gives no sequence number.
   * - A reply to a comment that a reviewer deleted fails with
   *   `comment-deleted`, so the agent can say why.
   */
  reply(actor: Actor, commentId: string, request: NewReply): CommentRecord {
    const { store } = this.deps;
    checkBody(request.body);
    return store.transaction(() => {
      const target = this.findComment(commentId);
      const review = this.openReview(target.reviewId);
      const root = target.threadId === null ? target : this.findComment(target.threadId);
      if (actor.kind === 'agent') {
        if (request.seq === undefined) {
          throw new CommentError('invalid', 'The agent must say which event it answers.', 'seq');
        }
        const answered = store.getEvent(review.id, request.seq);
        if (!answered || answered.payload.thread !== root.id) {
          throw new CommentError(
            'invalid',
            `Event ${request.seq} is not an event about this thread.`,
            'seq',
          );
        }
      } else if (request.seq !== undefined) {
        throw new CommentError('invalid', 'Only the agent says which event it answers.', 'seq');
      }
      const at = this.now();
      store.saveUser(actor.user);
      const reply: CommentRecord = {
        id: this.deps.newId(),
        reviewId: review.id,
        documentId: root.documentId,
        threadId: root.id,
        author: actor.user.id,
        authorKind: actor.kind,
        body: request.body,
        sentToAgent: actor.kind === 'human' && request.sentToAgent,
        answersSeq: actor.kind === 'agent' ? request.seq! : null,
        plannedChange: actor.kind === 'agent' && request.plannedChange === true,
        state: 'open',
        resolvedBy: null,
        createdAt: at,
        updatedAt: at,
      };
      store.insertComment(reply);
      this.event('comment.created', this.document(root), reply, this.latest(root), at);
      return reply;
    });
  }

  /** Change a comment's text. Only its writer may, in a browser, and only until someone replies after it. */
  edit(actor: Actor, commentId: string, body: string): CommentRecord {
    const { store } = this.deps;
    checkBody(body);
    return store.transaction(() => {
      const comment = this.changeableComment(actor, commentId, 'edit');
      const at = this.now();
      store.updateCommentBody(comment.id, body, at);
      const edited = { ...comment, body, updatedAt: at };
      const root = comment.threadId === null ? edited : this.findComment(comment.threadId);
      this.event('comment.updated', this.document(root), edited, this.latest(root), at);
      return edited;
    });
  }

  /**
   * Delete a comment. Only its writer may, in a browser, and only until
   * someone replies after it. Deleting a root deletes its thread. The event
   * keeps the comment's last text and quote.
   */
  delete(actor: Actor, commentId: string): void {
    const { store } = this.deps;
    store.transaction(() => {
      const comment = this.changeableComment(actor, commentId, 'delete');
      const root = comment.threadId === null ? comment : this.findComment(comment.threadId);
      const latest = this.latest(root);
      const document = this.document(root);
      store.deleteComment(comment.id);
      this.event('comment.deleted', document, comment, latest, this.now());
    });
  }

  /** Resolve the thread that holds `commentId`. Resolving a resolved thread changes nothing. */
  resolve(actor: Actor, commentId: string): CommentRecord {
    return this.setState(actor, commentId, 'resolved');
  }

  /**
   * Reopen the thread that holds `commentId`, and carry its last anchor
   * through the revisions published while it was resolved. Only a person in
   * a browser reopens a thread. Reopening an open thread changes nothing.
   */
  reopen(actor: Actor, commentId: string): CommentRecord {
    return this.setState(actor, commentId, 'open');
  }

  private setState(actor: Actor, commentId: string, state: ThreadState): CommentRecord {
    const { store, anchoring } = this.deps;
    return store.transaction(() => {
      const target = this.findComment(commentId);
      // A closed review still takes resolves and reopens, so reviewers can
      // tidy it up after the author has told the agent they're done.
      if (state === 'open' && actor.kind === 'agent') {
        throw new CommentError('forbidden', 'Only a reviewer in a browser reopens a thread.');
      }
      const root = target.threadId === null ? target : this.findComment(target.threadId);
      if (root.state === state) return root;
      const at = this.now();
      store.saveUser(actor.user);
      store.setThreadState(root.id, state, state === 'resolved' ? actor : null, at);
      const changed: CommentRecord = {
        ...root,
        state,
        resolvedBy: state === 'resolved' ? actor.user.id : null,
        updatedAt: at,
      };
      const latest =
        state === 'open' ? anchoring.carryForward(root.id, root.documentId) : this.latest(root);
      this.event(
        state === 'resolved' ? 'comment.resolved' : 'comment.reopened',
        this.document(root),
        changed,
        latest,
        at,
        actor,
      );
      return changed;
    });
  }

  private now(): string {
    return this.deps.now().toISOString();
  }

  private openReview(reviewId: string): ReviewRecord {
    const review = this.deps.store.getReview(reviewId);
    if (!review) throw new CommentError('review-not-found', 'No such review exists.');
    if (review.state === 'closed') {
      throw new CommentError('review-closed', 'The review is closed, so it takes no changes.');
    }
    return review;
  }

  private findComment(id: string): CommentRecord {
    const comment = this.deps.store.getComment(id);
    if (comment) return comment;
    if (this.deps.store.wasDeleted(id)) {
      throw new CommentError('comment-deleted', 'A reviewer deleted the comment.');
    }
    throw new CommentError('comment-not-found', 'No such comment exists.');
  }

  /** The comment, when `actor` may edit or delete it now. */
  private changeableComment(actor: Actor, id: string, verb: 'edit' | 'delete'): CommentRecord {
    const comment = this.findComment(id);
    this.openReview(comment.reviewId);
    if (
      actor.kind !== 'human' ||
      comment.authorKind !== 'human' ||
      comment.author !== actor.user.id
    ) {
      throw new CommentError('forbidden', `Only the comment's writer can ${verb} it.`);
    }
    if (this.deps.store.hasLaterReply(comment)) {
      throw new CommentError(
        'replied',
        `Someone has replied after the comment, so it can't be ${verb === 'edit' ? 'edited' : 'deleted'}. Reply instead.`,
      );
    }
    return comment;
  }

  private document(root: CommentRecord): DocumentRecord {
    const document = this.deps.store.getDocument(root.reviewId, root.documentId);
    if (!document) throw new Error(`Comment ${root.id} names no document of its review.`);
    return document;
  }

  private latest(root: CommentRecord): AnchorRecord {
    const latest = this.deps.store.anchorsOf(root.id).at(-1);
    if (!latest) throw new Error(`Comment ${root.id} has no anchor.`);
    return latest;
  }

  /** Write a comment event in the design's event format. */
  private event(
    type: string,
    document: DocumentRecord,
    comment: CommentRecord,
    latest: AnchorRecord,
    at: string,
    by?: Actor,
  ): void {
    const { store } = this.deps;
    store.appendEvent(
      comment.reviewId,
      type,
      commentEventPayload(store, document, comment, latest, by),
      at,
    );
  }
}

/**
 * The payload of an event about `comment`, in the design's event format.
 * `latest` must be the latest anchor of the comment's thread root, because a
 * reply's event carries its root's lines, anchor status and quote.
 */
export function commentEventPayload(
  store: Pick<CommentStore, 'userName'>,
  document: DocumentRecord,
  comment: CommentRecord,
  latest: AnchorRecord,
  by?: Actor,
): Record<string, unknown> {
  return {
    comment: comment.id,
    thread: comment.threadId ?? comment.id,
    repository: document.repository,
    document: document.path,
    documentId: document.id,
    revision: latest.revision,
    ...(latest.lines && { lines: [latest.lines.start, latest.lines.end] }),
    anchor: latest.anchor.status,
    quote: latest.anchor.quote,
    author: {
      name: store.userName(comment.author) ?? comment.author,
      kind: comment.authorKind,
    },
    ...(by && { by: { name: by.user.name, kind: by.kind } }),
    sentToAgent: comment.sentToAgent,
    reviewer_text: comment.body,
  };
}

/** Refuse a blank comment, and one over `MAX_COMMENT_BYTES`. */
function checkBody(body: string): void {
  if (body.trim() === '') throw new CommentError('invalid', 'A comment needs text.', 'body');
  if (encoder.encode(body).length > MAX_COMMENT_BYTES) {
    throw new CommentError(
      'too-large',
      `A comment may hold at most ${MAX_COMMENT_BYTES / 1024} KB.`,
      'body',
    );
  }
}
