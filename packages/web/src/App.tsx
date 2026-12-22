import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { htmlFormat } from '@doc-review/core';
import { AgentStatusLine } from './components/AgentStatusLine';
import { CommentForm } from './components/CommentForm';
import { CommentsRail } from './components/CommentsRail';
import { DisplayMenu } from './components/DisplayMenu';
import { DocumentList } from './components/DocumentList';
import { DocumentView, type LocalLink, type ScrollTarget } from './components/DocumentView';
import { MarkReviewed } from './components/MarkReviewed';
import { NewCommentQuote } from './components/NewCommentQuote';
import { OrphanedThreads } from './components/OrphanedThreads';
import { OwnerActions, UPDATE_REQUESTED_NOTICE } from './components/OwnerActions';
import { ResolveChanged } from './components/ResolveChanged';
import { RevisionBanner } from './components/RevisionBanner';
import { DiffSwitch, RevisionControls } from './components/RevisionControls';
import { TableOfContents, type TocHeading } from './components/TableOfContents';
import type { ThreadActions } from './components/ThreadCard';
import { useActiveHeading } from './hooks/useActiveHeading';
import { useDisplaySettings } from './hooks/useDisplaySettings';
import { NEW_COMMENT_ID, useMarginLayout } from './hooks/useMarginLayout';
import { useReviewEvents, type EventStreamConstructor } from './hooks/useReviewEvents';
import { useRevision, type RevisionCache } from './hooks/useRevision';
import { useSelection } from './hooks/useSelection';
import { StickyHeightsProbe, useStickyHeights } from './hooks/useStickyHeights';
import { buildAddress, parseAddress, type PageAddress } from './lib/address';
import {
  ApiError,
  createThread,
  deleteComment,
  editComment,
  fetchComments,
  fetchMe,
  fetchReview,
  imageAddresses,
  markReviewed,
  postReply,
  setThreadState,
  type CommentThread,
  type Me,
  type Review,
} from './lib/api';
import {
  defaultComparison,
  isReviewed,
  latestOf,
  revisionBanner,
  type BannerAction,
  type Comparison,
} from './lib/checkpoints';
import type { Highlight, SelectionHighlight } from './lib/comment-highlights';
import {
  changePublished,
  openThreadCounts,
  plannedChanges,
  threadsOnRevision,
} from './lib/comments';
import { findDocument, readingOrder, splitPath } from './lib/documents';
import { DraftsContext, type Drafts } from './lib/drafts';
import { AgentProgressContext, type AgentProgress } from './lib/agent-progress';
import { changedParagraphs, paragraphPlaces, stepParagraph } from './lib/change-steps';
import { readingPlace, stickyBarsHeight } from './lib/reading-place';
import { pageDiff, renderRevision } from './lib/render-revision';
import type { Reload } from './lib/review-events';

/**
 * The answer to the latest request for something the page shows. `key` names
 * what was asked for, so an answer for anything else counts as still loading.
 */
type Loaded<T> = { key: string } & (
  | { state: 'ready'; value: T }
  | { state: 'failed'; error: string }
);

interface Props {
  /** Replaced in tests, so no request leaves the page. */
  fetchFn?: typeof fetch;
  /** Replaced in tests with a fake that the test drives. Without one, the page gets no live updates. */
  eventSource?: EventStreamConstructor;
}

const NO_THREADS: CommentThread[] = [];
const NO_HIGHLIGHTS: Highlight[] = [];
/**
 * How far below the sticky bars a clicked card's highlight lands, in pixels.
 * A highlight closer than this to the window's bottom counts as out of view.
 */
const REVEAL_MARGIN = 48;

/** The review page: the document list and outline, the document, and the bars above it. */
export function App({ fetchFn = fetch, eventSource = globalThis.EventSource }: Props) {
  const [address, setAddress] = useState<PageAddress | null>(() =>
    parseAddress(window.location.pathname, window.location.search),
  );
  const [loadedReview, setReview] = useState<Loaded<Review> | null>(null);
  const [revisionCache] = useState<RevisionCache>(() => new Map());
  const [drafts] = useState<Drafts>(() => new Map());
  // The latest revision of each document that the page has shown the reader,
  // by document id, so the banner knows which revisions arrived while they read.
  const [seen, setSeen] = useState<Readonly<Record<string, number>>>({});
  // The banner the reader dismissed, until its document gets another revision.
  const [dismissedBanner, setDismissedBanner] = useState<string | null>(null);
  // The revision the reader made the selection on, which a new comment anchors to.
  const [selectionRevision, setSelectionRevision] = useState<number | undefined>(undefined);
  const [scrollTarget, setScrollTarget] = useState<ScrollTarget | null>(null);
  // How many paragraphs the diff in view marked on the page.
  const [paragraphCount, setParagraphCount] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  // The review whose author asked for an update that no new revision has
  // answered yet. Its notice stays while the reader moves between the
  // review's documents, so the reader can tell that the agent still works.
  const [updateRequestedFor, setUpdateRequestedFor] = useState<string | null>(null);
  const [headings, setHeadings] = useState<TocHeading[]>([]);
  const [panelOpen, setPanelOpen] = useState(true);
  const display = useDisplaySettings();
  const { setTopBar, setDocumentHeader, measure, stickyHeight } = useStickyHeights();
  const activeHeading = useActiveHeading(headings, stickyHeight);
  const documentHeading = useRef<HTMLHeadingElement | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [loadedComments, setComments] = useState<Loaded<CommentThread[]> | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [unpainted, setUnpainted] = useState<ReadonlySet<string>>(new Set());
  const [paintTick, setPaintTick] = useState(0);
  const articleRef = useRef<HTMLElement>(null);
  // A state, not a ref: the page measures the cards against this element,
  // which only exists once a document shows.
  const [page, setPage] = useState<HTMLDivElement | null>(null);
  const { selection, clearSelection, lockSelection } = useSelection(articleRef);
  // A selection and an active thread belong to the revision they were made
  // on, so the page drops them whenever it leaves for another place.
  const leaveRevision = useCallback(() => {
    clearSelection();
    setActiveThreadId(null);
  }, [clearSelection]);

  useEffect(() => {
    // The restored page is not the one a link opened, so it starts at the top
    // with no notice about the link.
    const onPopState = () => {
      setAddress(parseAddress(window.location.pathname, window.location.search));
      setScrollTarget(null);
      setNotice(null);
      leaveRevision();
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [leaveRevision]);

  /**
   * Go to another place in the review. `keepDrafts` keeps the selection a new
   * comment is written on, for a switch to another revision or a diff of the
   * same document, so an unsent comment survives it.
   */
  const navigate = useCallback(
    (next: PageAddress, target: ScrollTarget | null = null, keepDrafts = false) => {
      window.history.pushState(null, '', buildAddress(next));
      setAddress(next);
      setScrollTarget(target);
      setNotice(null);
      if (!keepDrafts) leaveRevision();
    },
    [leaveRevision],
  );

  const reviewId = address?.reviewId;

  useEffect(() => {
    let cancelled = false;
    // Without a signed-in person, the page offers no Edit or Delete.
    fetchMe(fetchFn).then(
      (value) => !cancelled && setMe(value),
      () => !cancelled && setMe(null),
    );
    return () => {
      cancelled = true;
    };
  }, [fetchFn]);

  // Every fetch of the review or the comments takes a number, and only the
  // newest fetch may set them, so a slow answer never replaces a newer one.
  const reviewRequest = useRef(0);
  const commentsRequest = useRef(0);

  // The review in view. A write that finishes after the reader moved to another
  // review must not reload, or its number would drop the new review's fetch.
  const reviewInView = useRef(reviewId);

  const loadReview = useCallback(
    (forReview: string) => {
      const request = ++reviewRequest.current;
      return fetchReview(forReview, fetchFn).then(
        (value) => {
          if (request === reviewRequest.current) {
            setReview({ key: forReview, state: 'ready', value });
          }
        },
        (error: unknown) => {
          if (request !== reviewRequest.current) return;
          // A reload that fails keeps the review on screen, so a server that
          // restarts never blanks the page under a reader.
          setReview((shown) =>
            shown?.key === forReview && shown.state === 'ready'
              ? shown
              : { key: forReview, state: 'failed', error: reviewError(error) },
          );
        },
      );
    },
    [fetchFn],
  );

  const loadComments = useCallback(
    (forReview: string) => {
      const request = ++commentsRequest.current;
      return fetchComments(forReview, fetchFn).then(
        (value) => {
          if (request === commentsRequest.current) {
            setComments({ key: forReview, state: 'ready', value });
          }
        },
        (error: unknown) => {
          if (request === commentsRequest.current) {
            setComments({ key: forReview, state: 'failed', error: errorMessage(error) });
          }
        },
      );
    },
    [fetchFn],
  );

  const reloadComments = useCallback(async () => {
    if (!reviewId || reviewId !== reviewInView.current) return;
    await loadComments(reviewId);
  }, [reviewId, loadComments]);

  const reloadReview = useCallback(async () => {
    if (!reviewId || reviewId !== reviewInView.current) return;
    await loadReview(reviewId);
  }, [reviewId, loadReview]);

  const onUpdateRequested = useCallback(async () => {
    if (!reviewId) return;
    setUpdateRequestedFor(reviewId);
    await reloadReview();
  }, [reviewId, reloadReview]);

  useEffect(() => {
    reviewInView.current = reviewId;
    if (!reviewId) return;
    void loadReview(reviewId);
    void loadComments(reviewId);
  }, [reviewId, loadReview, loadComments]);

  const onLiveChange = useCallback(
    (reload: Reload) => {
      if (reload.newRevision) setUpdateRequestedFor(null);
      if (reload.review) void reloadReview();
      if (reload.comments) void reloadComments();
    },
    [reloadReview, reloadComments],
  );
  const { status: agentStatus, received: agentReceived } = useReviewEvents(
    reviewId,
    eventSource,
    onLiveChange,
  );
  const agentProgress = useMemo<AgentProgress | null>(
    () =>
      agentStatus && agentReceived !== null
        ? { watching: agentStatus.watching, received: agentReceived }
        : null,
    [agentStatus, agentReceived],
  );

  const review = loadedReview?.key === reviewId ? loadedReview : null;
  const documents = useMemo(
    () => (review?.state === 'ready' ? readingOrder(review.value.documents) : []),
    [review],
  );
  const document = address?.documentId
    ? documents.find((d) => d.id === address.documentId)
    : documents[0];
  const latest = document?.revisions[document.revisions.length - 1]?.number;
  const number = address?.revision ?? latest;
  // In a diff, `number` is its newer side, and the page shows that revision with the marks.
  const compareFrom = number !== undefined ? address?.compare : undefined;
  const comparison: Comparison | null =
    compareFrom !== undefined && number !== undefined ? { from: compareFrom, to: number } : null;
  const revision = useRevision(reviewId, document?.id, number, fetchFn, revisionCache);
  const olderRevision = useRevision(
    reviewId,
    document?.id,
    comparison?.from,
    fetchFn,
    revisionCache,
  );

  useEffect(() => {
    if (review?.state === 'ready') window.document.title = `${review.value.title} · doc-review`;
  }, [review]);

  const shownRevision = revision?.state === 'ready' ? revision.value : null;

  const comments = loadedComments?.key === reviewId ? loadedComments : null;
  const threads = comments?.state === 'ready' ? comments.value : NO_THREADS;
  const openCounts = useMemo(() => openThreadCounts(threads), [threads]);
  const shownNumber = shownRevision?.number;
  const shownDocument = document?.id;
  const onRevision = useMemo(
    () =>
      shownDocument !== undefined && shownNumber !== undefined
        ? threadsOnRevision(threads, shownDocument, shownNumber, showResolved)
        : { anchored: [], orphaned: [] },
    [threads, shownDocument, shownNumber, showResolved],
  );
  const resolvedHere = useMemo(
    () =>
      shownDocument !== undefined && shownNumber !== undefined
        ? threadsOnRevision(threads, shownDocument, shownNumber, true).anchored.filter(
            (t) => t.thread.state === 'resolved',
          ).length
        : 0,
    [threads, shownDocument, shownNumber],
  );
  // The open threads in view whose planned change the agent has published.
  const changedHere = useMemo(
    () =>
      document
        ? [...onRevision.anchored, ...onRevision.orphaned]
            .filter(({ thread }) => changePublished(thread, document))
            .map(({ thread }) => thread.id)
        : [],
    [onRevision, document],
  );
  const highlights = useMemo<Highlight[]>(
    () =>
      onRevision.anchored.length === 0
        ? NO_HIGHLIGHTS
        : onRevision.anchored.map(({ thread, anchor }) => ({
            id: thread.id,
            quote: anchor.quote,
            prefix: anchor.prefix,
            suffix: anchor.suffix,
            hint: anchor.start,
            diagramIndex: anchor.diagramIndex,
          })),
    [onRevision],
  );
  const readOnly = review?.state === 'ready' && review.value.state === 'closed';
  const ownerBrowser = review?.state === 'ready' && me !== null && review.value.owner.id === me.id;
  const commenting = selection !== null && !readOnly && shownRevision !== null;
  const selectionHighlight = useMemo<SelectionHighlight | null>(
    () =>
      commenting && selection
        ? {
            text: selection.text,
            contextBefore: selection.contextBefore,
            contextAfter: selection.contextAfter,
            offset: selection.offset,
            diagramIndex: selection.diagramIndex,
          }
        : null,
    [commenting, selection],
  );
  // Names the selection the new-comment form is on, so a new selection gets a
  // new form and the rail knows when the form has moved to it.
  const newCommentKey = commenting && selection ? `${selection.offset}:${selection.text}` : null;
  const railIds = useMemo(
    () => [...(commenting ? [NEW_COMMENT_ID] : []), ...onRevision.anchored.map((t) => t.thread.id)],
    [commenting, onRevision],
  );
  const layout = useMarginLayout(
    page,
    railIds,
    commenting ? NEW_COMMENT_ID : activeThreadId,
    paintTick,
    newCommentKey,
  );

  // A click on a card makes its thread active, and the layout moves the card
  // beside the thread's highlight. When that highlight is out of view, the
  // page scrolls it to just below the sticky bars. A click on a highlight
  // needs no scroll, because the reader is looking at the text already.
  const selectCard = useCallback(
    (threadId: string) => {
      setActiveThreadId(threadId);
      const anchorTop = layout.anchorTops.get(threadId);
      if (threadId === activeThreadId || !page || anchorTop === undefined) return;
      const textTop = page.getBoundingClientRect().top + anchorTop;
      if (textTop >= stickyHeight && textTop <= window.innerHeight - REVEAL_MARGIN) return;
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
      window.scrollBy?.({
        top: textTop - stickyHeight - REVEAL_MARGIN,
        behavior: reduced ? 'auto' : 'smooth',
      });
    },
    [activeThreadId, page, layout.anchorTops, stickyHeight],
  );

  const onPainted = useCallback((next: ReadonlySet<string>) => {
    setUnpainted((prev) =>
      prev.size === next.size && [...next].every((id) => prev.has(id)) ? prev : new Set(next),
    );
    setPaintTick((tick) => tick + 1);
  }, []);

  // Every write reloads the threads, whether it worked or not, because a
  // failure such as a deleted comment means the page shows stale threads.
  const actions = useMemo<ThreadActions>(() => {
    const thenReload = async (write: () => Promise<void>) => {
      try {
        await write();
      } finally {
        await reloadComments();
      }
    };
    return {
      reply: (threadId, body, sentToAgent) =>
        thenReload(() => postReply(threadId, { body, sentToAgent }, fetchFn)),
      edit: (commentId, body) => thenReload(() => editComment(commentId, body, fetchFn)),
      remove: (commentId) => thenReload(() => deleteComment(commentId, fetchFn)),
      setState: (threadId, state) => thenReload(() => setThreadState(threadId, state, fetchFn)),
    };
  }, [reloadComments, fetchFn]);

  // The form for a new comment sits level with the selected text, as the
  // active card would, so the page ends the active thread whenever the form
  // opens for a selection. That includes a reopened review that opens the form
  // for a selection made while it was closed. The page ends the thread in the
  // render that opens the form, not in an effect after it. The card then
  // collapses before the layout measures the cards and places the form. The
  // page keys on the selection and on the review being open, and leaves out
  // the revision in view. That revision drops out while a switched-to revision
  // loads, so a switch that keeps the unsent comment keeps the active thread too.
  const formSelection = readOnly ? null : selection;
  const [lastFormSelection, setLastFormSelection] = useState(formSelection);
  if (formSelection !== lastFormSelection) {
    setLastFormSelection(formSelection);
    if (formSelection) setActiveThreadId(null);
  }

  // A selection belongs to the revision it was made on, which stays its
  // revision when the reader takes the unsent comment to a newer one.
  useEffect(() => {
    // The state follows the selection hook's state; it changes once per selection.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelectionRevision(selection ? shownNumber : undefined);
    // Only a new selection takes the revision in view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection]);

  const postThread = useCallback(
    async (body: string, sentToAgent: boolean) => {
      const madeOn = selectionRevision ?? shownNumber;
      if (!reviewId || !shownDocument || madeOn === undefined || !selection) return;
      const created = await createThread(
        reviewId,
        {
          documentId: shownDocument,
          revision: madeOn,
          body,
          sentToAgent,
          anchor: {
            quote: selection.text,
            prefix: selection.contextBefore,
            suffix: selection.contextAfter,
            offset: selection.offset,
            ...(selection.diagramIndex !== undefined && {
              diagramIndex: selection.diagramIndex,
            }),
          },
        },
        fetchFn,
      );
      clearSelection();
      // The new thread takes the form's place beside its text, open, as the
      // active thread.
      if (created) setActiveThreadId(created);
      await reloadComments();
    },
    [
      reviewId,
      shownDocument,
      shownNumber,
      selectionRevision,
      selection,
      fetchFn,
      clearSelection,
      reloadComments,
    ],
  );
  const documentPath = document?.path;
  // A shown revision always belongs to the document in view, because its key
  // holds the document's id, and a document's path never changes.
  const shownPage = useMemo(
    () =>
      shownRevision && documentPath && reviewId
        ? renderRevision(
            shownRevision.content,
            documentPath,
            imageAddresses(reviewId, shownRevision.images),
          )
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shownRevision],
  );
  const html = shownPage?.html ?? '';
  const olderShown = comparison && olderRevision?.state === 'ready' ? olderRevision.value : null;
  const diff = useMemo(() => {
    if (!shownPage || !olderShown || !documentPath || !reviewId) return null;
    const older = renderRevision(
      olderShown.content,
      documentPath,
      imageAddresses(reviewId, olderShown.images),
    );
    return pageDiff(older, shownPage, documentPath);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownPage, olderShown]);

  // The banner counts a revision as arrived once it is newer than the latest
  // the page has shown the reader of that document.
  const shownDocumentLatest = document ? latestOf(document) : undefined;
  useEffect(() => {
    if (!shownDocument || shownDocumentLatest === undefined || number === undefined) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSeen((prev) => {
      const current = prev[shownDocument];
      if (current !== undefined && number < shownDocumentLatest) return prev;
      if (current === shownDocumentLatest) return prev;
      return { ...prev, [shownDocument]: shownDocumentLatest };
    });
  }, [shownDocument, shownDocumentLatest, number]);

  const shownDocumentId = document?.id;
  const openDocument = useCallback(
    (documentId: string, target: ScrollTarget | null = null) => {
      const opened = documents.find((d) => d.id === documentId);
      const newest = opened?.revisions[opened.revisions.length - 1]?.number;
      // A link inside the shown document keeps the revision or the diff in view.
      const same = documentId === shownDocumentId && number !== undefined;
      const revision = same ? number : newest;
      if (reviewId && revision !== undefined) {
        navigate(
          {
            reviewId,
            documentId,
            revision,
            ...(same && compareFrom !== undefined && { compare: compareFrom }),
          },
          target,
        );
      }
    },
    [reviewId, documents, navigate, shownDocumentId, number, compareFrom],
  );

  // Once the page knows which document and revision it shows, the address
  // names them, so a reload or a shared link opens the same revision even after
  // the agent publishes another. This replaces the history entry, so the Back
  // button skips the incomplete address. The `address` state takes the full
  // address too, so a revision the agent publishes while the reader reads
  // never replaces the text in view.
  const addressIsComplete = address?.documentId !== undefined && address.revision !== undefined;
  const revisionReady = revision?.state === 'ready';
  useEffect(() => {
    if (!reviewId || !shownDocumentId || number === undefined) return;
    if (!revisionReady || addressIsComplete) return;
    const full: PageAddress = {
      reviewId,
      documentId: shownDocumentId,
      revision: number,
      ...(compareFrom !== undefined && { compare: compareFrom }),
    };
    window.history.replaceState(null, '', buildAddress(full));
    // The state follows the history entry it mirrors. It changes once per
    // incomplete address, so it cascades into one more render at most.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAddress(full);
  }, [reviewId, shownDocumentId, number, revisionReady, addressIsComplete, compareFrom]);

  const onLocalLink = useCallback(
    (link: LocalLink) => {
      // A document's name need not end in .md, such as README, so every local
      // link may name one. A path outside the repository never matches.
      const linked = document && findDocument(documents, document.repository, link.path);
      if (linked) {
        openDocument(linked.id, { fragment: link.fragment, line: link.line });
      } else {
        setNotice(`${link.path} isn't part of this review, so it can't open here.`);
      }
    },
    [document, documents, openDocument],
  );

  if (!address) {
    return (
      <PageMessage
        title="This isn't a review page"
        detail="Open the link that doc-review publish printed."
      />
    );
  }
  if (!review) return <PageMessage title="Loading the review…" />;
  if (review.state === 'failed')
    return <PageMessage title="The review can't be shown" detail={review.error} />;
  if (!document) {
    return (
      <PageMessage title="The review can't be shown" detail="This review has no such document.">
        {documents[0] && (
          <button
            type="button"
            className="text-link underline"
            onClick={() => openDocument(documents[0].id)}
          >
            Open the review's first document
          </button>
        )}
      </PageMessage>
    );
  }

  const { name, folder } = splitPath(document.path);
  const position = documents.indexOf(document);
  const previous = documents[position - 1];
  const next = documents[position + 1];
  const reading = number ?? 1;
  const now = new Date();
  const documentId = document.id;
  // Another revision or diff of the document in view opens at the reader's place.
  const keepPlace = (): ScrollTarget | null => {
    const place =
      articleRef.current && shownRevision
        ? readingPlace(articleRef.current, shownRevision.content, stickyBarsHeight())
        : null;
    return place && { place };
  };
  const show = (view: { revision: number; compare?: number }) =>
    navigate(
      {
        reviewId: address.reviewId,
        documentId,
        revision: view.revision,
        ...(view.compare !== undefined && { compare: view.compare }),
      },
      keepPlace(),
      true,
    );
  const showComparison = (next: Comparison) => show({ revision: next.to, compare: next.from });
  const toggleDiff = () => {
    if (comparison) {
      show({ revision: comparison.to });
      return;
    }
    const next = defaultComparison(document, reading);
    if (next) showComparison(next);
  };
  const bannerKey = `${documentId}:${latest}:${document.checkpoint?.revision ?? 0}`;
  const banner =
    dismissedBanner === bannerKey
      ? null
      : revisionBanner(
          document,
          { revision: reading, ...(comparison && { compare: comparison.from }) },
          seen[documentId],
        );
  const onBannerAction = (action: BannerAction) => {
    if (action.kind === 'open-latest') show({ revision: action.revision });
    else showComparison(action.comparison);
  };
  const markRevision = async (revision: number) => {
    await markReviewed(address.reviewId, documentId, revision, fetchFn);
    await reloadReview();
  };
  // Each thread takes its own request, and the page reloads the threads once
  // after the last, whether each worked or not.
  const resolveThreads = async (threadIds: readonly string[]) => {
    const results = await Promise.allSettled(
      threadIds.map((threadId) => setThreadState(threadId, 'resolved', fetchFn)),
    );
    await reloadComments();
    if (results.some((result) => result.status === 'rejected'))
      throw new Error("Some threads weren't resolved. Try again.");
  };
  const changeCount = diff?.diff.changes ?? 0;
  // The page counts the paragraphs that the changes fall in. When it could
  // mark none of the diff's changes, it gives the diff's own count.
  const changeSummary =
    paragraphCount > 0
      ? `${paragraphCount} ${paragraphCount === 1 ? 'changed paragraph' : 'changed paragraphs'}`
      : `${changeCount} ${changeCount === 1 ? 'change' : 'changes'}`;
  // A step starts from the last step's paragraph while it is in view, and
  // otherwise from where the reader is reading.
  const stepToChange = (direction: 1 | -1) => {
    const container = articleRef.current;
    if (!container) return;
    const places = paragraphPlaces(changedParagraphs(container));
    if (places.length === 0) return;
    const start = {
      places,
      line: stickyBarsHeight(),
      bottom: window.innerHeight,
      last: scrollTarget?.changedParagraph,
    };
    setScrollTarget({ changedParagraph: stepParagraph(start, direction) });
  };
  // The rail is empty when it has no thread to show and no comment being written.
  const railEmpty =
    comments?.state !== 'failed' && onRevision.anchored.length === 0 && !(commenting && selection);
  const openHere =
    onRevision.anchored.filter((t) => t.thread.state === 'open').length +
    onRevision.orphaned.filter((t) => t.thread.state === 'open').length;
  const threadProps = {
    activeThreadId,
    me,
    readOnly,
    now,
    actions,
    onSelect: selectCard,
  };

  return (
    <DraftsContext.Provider value={drafts}>
      <AgentProgressContext.Provider value={agentProgress}>
        <div className="min-h-screen bg-page text-ink text-sm">
          {/* The top bar holds what applies to the whole review. What applies to
            the document in view sits in the document's own header, at the top
            of the card that holds the document. */}
          <header ref={setTopBar} className="sticky top-0 z-20 bg-page border-b border-line">
            {/* The side panel comes before the document in the tab order, and a
              long outline puts many stops in front of the document's controls. */}
            <button
              type="button"
              onClick={() => documentHeading.current?.focus()}
              className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-30 focus:px-3 focus:py-1.5 focus:rounded-md focus:border focus:border-line-input focus:bg-surface focus:text-link"
            >
              Skip to the document
            </button>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-3 px-5 py-2.5">
              <button
                type="button"
                aria-label={panelOpen ? 'Hide the side panel' : 'Show the side panel'}
                title={panelOpen ? 'Hide the side panel' : 'Show the side panel'}
                aria-expanded={panelOpen}
                onClick={() => setPanelOpen(!panelOpen)}
                className="-mr-2 flex items-center justify-center w-[34px] h-[34px] rounded-md border border-line-input bg-surface text-ink-2"
              >
                <svg
                  aria-hidden="true"
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <rect x="3" y="4" width="18" height="16" rx="2" />
                  <path d="M9 4v16" />
                </svg>
              </button>
              <div className="flex items-center gap-2 font-bold text-[15px]">
                <svg
                  aria-hidden="true"
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="var(--link)"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
                  <path d="M14 3v5h5" />
                  <path d="M9 13h6" />
                  <path d="M9 17h4" />
                </svg>
                doc-review
              </div>
              <div className="flex items-center gap-2.5 min-w-0">
                <h1 className="m-0 font-semibold text-[15px] truncate">{review.value.title}</h1>
                <span
                  className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                    review.value.state === 'open'
                      ? 'bg-open-bg text-open-ink'
                      : 'bg-closed-bg text-closed-ink'
                  }`}
                >
                  {review.value.state === 'open' ? 'Open' : 'Closed'}
                </span>
              </div>
              <div className="ml-auto flex items-center gap-3">
                <AgentStatusLine status={agentStatus} now={now} />
                <DisplayMenu settings={display.settings} onChange={display.setSettings} />
                {ownerBrowser && !readOnly && (
                  <OwnerActions
                    reviewId={address.reviewId}
                    fetchFn={fetchFn}
                    onNotice={setNotice}
                    onClosed={() => void reloadReview()}
                    onRequested={onUpdateRequested}
                    plannedChanges={
                      comments?.state === 'ready'
                        ? plannedChanges(comments.value, documents, review.value.updateRequestedAt)
                        : null
                    }
                  />
                )}
              </div>
            </div>
            {readOnly && (
              <p className="m-0 px-5 py-2 border-t border-line-soft bg-closed-bg text-closed-ink">
                This review is closed. You can still read it and resolve threads, but nobody can add
                or change comments.
              </p>
            )}
            {updateRequestedFor === reviewId && (
              <NoticeBar
                message={UPDATE_REQUESTED_NOTICE}
                onDismiss={() => setUpdateRequestedFor(null)}
              />
            )}
            {notice && <NoticeBar message={notice} onDismiss={() => setNotice(null)} />}
          </header>

          <div className="flex items-start">
            {panelOpen && (
              <aside
                aria-label="Documents and outline"
                className="sticky top-[var(--top-bar-height)] flex-none w-[280px] max-h-[calc(100vh-var(--top-bar-height))] overflow-y-auto px-3 pt-4 pb-6 flex flex-col gap-4"
              >
                <section aria-labelledby="doc-review:documents-heading">
                  <h2
                    id="doc-review:documents-heading"
                    className="px-2 pb-1 text-xs font-semibold text-muted"
                  >
                    Documents
                  </h2>
                  <DocumentList
                    documents={documents}
                    currentId={document.id}
                    openCounts={openCounts}
                    onOpen={(id) => openDocument(id)}
                  />
                </section>
                <section
                  aria-labelledby="doc-review:outline-heading"
                  className="border-t border-line-soft pt-3.5"
                >
                  <h2
                    id="doc-review:outline-heading"
                    className="px-2.5 pb-2 text-xs font-semibold text-muted"
                  >
                    Outline
                  </h2>
                  <TableOfContents
                    headings={headings}
                    activeHeadingId={activeHeading}
                    onHeadingClick={(id) =>
                      window.document.getElementById(id)?.scrollIntoView?.({ block: 'start' })
                    }
                  />
                </section>
              </aside>
            )}

            <main className="flex-1 min-w-0 px-6 pb-16">
              {/* The document's card. Its header sticks below the top bar, so the
                document's name and its controls stay in view, and it keeps the
                banner about newer revisions with them. The sticky element holds
                the gap above the card and draws the card's top border, so it
                sticks where it starts. The header's buttons then stay under the
                pointer when a click on one scrolls the page. The gap's background
                also covers the card's side borders as the document scrolls under
                it. */}
              <section
                aria-labelledby="doc-review:document-heading"
                className="mx-auto max-w-[1200px] rounded-b-lg border-x border-b border-line"
              >
                <div
                  ref={setDocumentHeader}
                  className="sticky top-[var(--top-bar-height)] z-10 -mx-px pt-5 bg-page"
                >
                  <div className="rounded-t-lg border border-line bg-page-alt">
                    <div className="flex flex-col gap-2 px-5 py-2.5">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] text-muted">
                        <h2
                          ref={documentHeading}
                          id="doc-review:document-heading"
                          tabIndex={-1}
                          className="m-0 min-w-0 break-all text-[13px] font-normal"
                        >
                          {document.repository} / {folder && `${folder.replaceAll('/', ' / ')} / `}
                          <span className="text-[15px] font-semibold text-ink">{name}</span>
                        </h2>
                        <span className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-2">
                          {comments?.state === 'ready' && (
                            <span>
                              {openHere} open {openHere === 1 ? 'comment' : 'comments'}
                            </span>
                          )}
                          <ResolveChanged threadIds={changedHere} onResolve={resolveThreads} />
                          {resolvedHere > 0 && (
                            <button
                              type="button"
                              aria-pressed={showResolved}
                              onClick={() => setShowResolved(!showResolved)}
                              className="text-link underline"
                            >
                              {showResolved ? 'Hide resolved' : `Show resolved (${resolvedHere})`}
                            </button>
                          )}
                          <span className="flex items-center gap-1">
                            <button
                              type="button"
                              aria-label="Previous document"
                              disabled={!previous}
                              onClick={() => previous && openDocument(previous.id)}
                              className="w-7 h-7 rounded-md border border-line-input bg-surface text-ink-2 disabled:opacity-40"
                            >
                              ‹
                            </button>
                            <span className="px-1">
                              Document {position + 1} of {documents.length}
                            </span>
                            <button
                              type="button"
                              aria-label="Next document"
                              disabled={!next}
                              onClick={() => next && openDocument(next.id)}
                              className="w-7 h-7 rounded-md border border-line-input bg-surface text-ink-2 disabled:opacity-40"
                            >
                              ›
                            </button>
                          </span>
                        </span>
                      </div>
                      {/* The diff switch opens the row, beside the revision pickers it
                      changes, and Mark as reviewed keeps a fixed size at the right end.
                      What changes with the view sits between them, so neither control
                      moves when the reader turns the diff on. Both stay at the top when
                      a narrow window wraps the middle. A window too narrow for the
                      middle's minimum width moves Mark as reviewed to a row of its own. */}
                      <div className="flex flex-wrap items-start gap-x-4 gap-y-2.5">
                        <div className="flex-none">
                          <DiffSwitch
                            on={comparison !== null}
                            revisionCount={document.revisions.length}
                            onToggle={toggleDiff}
                          />
                        </div>
                        <div className="flex flex-1 min-w-[13rem] flex-wrap items-center gap-x-4 gap-y-2.5">
                          <RevisionControls
                            revisions={document.revisions}
                            reading={reading}
                            comparison={comparison}
                            now={now}
                            onRead={(picked) => show({ revision: picked })}
                            onCompare={showComparison}
                          />
                          {comparison && diff && (
                            <span className="flex items-center gap-1.5 text-[13px]">
                              <span className="text-muted">
                                {changeCount === 0
                                  ? `Revisions ${comparison.from} and ${comparison.to} read the same.`
                                  : changeSummary}
                              </span>
                              {paragraphCount > 0 && (
                                <>
                                  <button
                                    type="button"
                                    aria-label="Previous change"
                                    onClick={() => stepToChange(-1)}
                                    className="w-7 h-7 rounded-md border border-line-input bg-surface text-ink-2"
                                  >
                                    ↑
                                  </button>
                                  <button
                                    type="button"
                                    aria-label="Next change"
                                    onClick={() => stepToChange(1)}
                                    className="w-7 h-7 rounded-md border border-line-input bg-surface text-ink-2"
                                  >
                                    ↓
                                  </button>
                                </>
                              )}
                            </span>
                          )}
                          {reading !== latest && !comparison && !banner && (
                            <span className="text-muted">
                              You're reading an older revision.{' '}
                              <button
                                type="button"
                                className="text-link font-semibold underline"
                                onClick={() =>
                                  navigate(
                                    {
                                      reviewId: address.reviewId,
                                      documentId: document.id,
                                      revision: latest,
                                    },
                                    keepPlace(),
                                  )
                                }
                              >
                                Go to the latest revision
                              </button>
                            </span>
                          )}
                        </div>
                        {me && (
                          <div className="flex-none ml-auto">
                            <MarkReviewed
                              revision={reading}
                              reviewed={isReviewed(document, reading)}
                              readOnly={readOnly}
                              onMark={markRevision}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                    {banner && (
                      <RevisionBanner
                        banner={banner}
                        onAction={onBannerAction}
                        onDismiss={() => setDismissedBanner(bannerKey)}
                      />
                    )}
                  </div>
                </div>
                {/* After the header and before the document, so the header's
                  height is measured before the document scrolls. */}
                <StickyHeightsProbe measure={measure} />
                <div className="below-sticky-bars px-10 pt-6 pb-10">
                  <div ref={setPage} className="@container flex items-start justify-center gap-8">
                    {/* An HTML document takes the card's full width, because reports
                      are laid out for wider pages than a markdown column. */}
                    <div
                      className={`w-full min-w-0 ${shownPage?.format === htmlFormat.name ? '' : 'max-w-[760px]'}`}
                    >
                      {revision?.state === 'failed' ? (
                        <div
                          role="alert"
                          className="p-4 rounded-md border border-notice-line bg-notice-bg text-notice-ink"
                        >
                          <p className="m-0">{revision.error}</p>
                          {reading !== latest && !comparison && (
                            <button
                              type="button"
                              className="mt-2 font-semibold underline"
                              onClick={() =>
                                navigate({
                                  reviewId: address.reviewId,
                                  documentId: document.id,
                                  revision: latest,
                                })
                              }
                            >
                              Go to the latest revision
                            </button>
                          )}
                        </div>
                      ) : comparison && olderRevision?.state === 'failed' ? (
                        <div
                          role="alert"
                          className="p-4 rounded-md border border-notice-line bg-notice-bg text-notice-ink"
                        >
                          <p className="m-0">{olderRevision.error}</p>
                          <button
                            type="button"
                            className="mt-2 font-semibold underline"
                            onClick={() => show({ revision: comparison.to })}
                          >
                            Show revision {comparison.to} without changes
                          </button>
                        </div>
                      ) : shownRevision && shownPage && (!comparison || diff) ? (
                        <DocumentView
                          html={html}
                          diff={diff}
                          format={shownPage.format}
                          diagramSources={shownPage.diagramSources}
                          css={shownPage.rendered.css}
                          fonts={shownPage.rendered.fonts}
                          source={shownRevision.content}
                          theme={display.theme}
                          scrollTarget={scrollTarget}
                          onHeadings={setHeadings}
                          onLocalLink={onLocalLink}
                          articleRef={articleRef}
                          highlights={highlights}
                          selection={selectionHighlight}
                          activeThreadId={activeThreadId}
                          onHighlightClick={setActiveThreadId}
                          onPainted={onPainted}
                          onChangedParagraphs={setParagraphCount}
                        />
                      ) : (
                        <p className="text-muted">Loading the document…</p>
                      )}
                      {shownRevision && (
                        <OrphanedThreads threads={onRevision.orphaned} {...threadProps} />
                      )}
                    </div>
                    {shownRevision && (
                      // An empty rail gives its width to the text when keeping it would
                      // squeeze the text under 600px, which takes a page under 952px.
                      // A wider page keeps the rail's space, so the text doesn't move
                      // when the first comment opens. In a narrower one, the text
                      // narrows when a selection opens the comment form.
                      <aside
                        aria-label="Comments"
                        className={`flex-none w-[320px] ${railEmpty ? 'hidden @min-[952px]:block' : ''}`}
                      >
                        {comments?.state === 'failed' ? (
                          <p className="m-0 px-3 py-2.5 rounded-md border border-notice-line bg-notice-bg text-notice-ink text-[13px]">
                            The comments can't be shown. {comments.error}
                          </p>
                        ) : (
                          <CommentsRail
                            layout={layout}
                            threads={onRevision.anchored}
                            unpainted={unpainted}
                            {...threadProps}
                            newComment={
                              commenting &&
                              selection && (
                                <div className="flex flex-col gap-2.5">
                                  <NewCommentQuote key={newCommentKey} quote={selection.text} />
                                  <CommentForm
                                    key={newCommentKey}
                                    draftKey={`new:${newCommentKey}`}
                                    label="New comment"
                                    submitLabel="Comment"
                                    initialSendToAgent
                                    onStartTyping={lockSelection}
                                    onSubmit={postThread}
                                    onCancel={clearSelection}
                                  />
                                </div>
                              )
                            }
                          />
                        )}
                      </aside>
                    )}
                  </div>
                </div>
              </section>
            </main>
          </div>
        </div>
      </AgentProgressContext.Provider>
    </DraftsContext.Provider>
  );
}

/** A message in the top bar's notice bar, which the reader can dismiss. */
function NoticeBar({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-3.5 gap-y-2 px-5 py-2 bg-notice-bg border-t border-notice-line text-notice-ink"
    >
      <span>{message}</span>
      <button type="button" className="font-semibold underline" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}

function PageMessage({
  title,
  detail,
  children,
}: {
  title: string;
  detail?: string;
  children?: ReactNode;
}) {
  return (
    <main className="min-h-screen bg-page text-ink flex items-start justify-center px-6 py-24">
      <div className="max-w-lg">
        <h1 className="text-xl font-semibold m-0">{title}</h1>
        {detail && <p className="mt-3 text-ink-2">{detail}</p>}
        {children && <div className="mt-3">{children}</div>}
      </div>
    </main>
  );
}

function reviewError(error: unknown): string {
  if (error instanceof ApiError && error.status === 404) {
    return 'No review has this link. The link may be mistyped, or the review was deleted.';
  }
  return errorMessage(error);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
