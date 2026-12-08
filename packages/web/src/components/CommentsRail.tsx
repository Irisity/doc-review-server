/*
 * Copied from md-redline (https://github.com/dejuknow/md-redline) at commit
 * 250bd6a. THIRD_PARTY_NOTICES.md lists the file and any changes made to it.
 *
 * MIT License
 *
 * Copyright (c) 2026 Dennis Ju
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

import { useCallback, useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { NEW_COMMENT_ID, type MarginLayout } from '../hooks/useMarginLayout';
import type { Me } from '../lib/api';
import type { ThreadOnRevision } from '../lib/comments';
import { ThreadCard, type ThreadActions } from './ThreadCard';

interface Props {
  layout: MarginLayout;
  /** The threads that sit on text in the revision in view. */
  threads: readonly ThreadOnRevision[];
  /** Threads whose quote the page could not find, which stack at the top. */
  unpainted: ReadonlySet<string>;
  activeThreadId: string | null;
  me: Me | null;
  readOnly: boolean;
  now: Date;
  actions: ThreadActions;
  onSelect: (threadId: string) => void;
  /**
   * The form for a new comment, which lines up with the selection it is on.
   * The rail focuses its first text field once the form sits beside the
   * selection, so the form must not take the focus itself.
   */
  newComment: ReactNode | null;
}

/**
 * The cards beside the document, each lined up with its highlight. All
 * geometry comes from useMarginLayout; this component only renders.
 */
export function CommentsRail({
  layout,
  threads,
  unpainted,
  activeThreadId,
  me,
  readOnly,
  now,
  actions,
  onSelect,
  newComment,
}: Props) {
  const newCommentCard = useRef<HTMLDivElement | null>(null);

  // The new-comment form takes the focus only once it sits beside its
  // selection. A browser scrolls a field it focuses into view, and before the
  // layout measures the selection, the form sits at the top of the rail or
  // beside an earlier selection. Focusing it there would scroll the page away
  // from the text the reader just selected. The rail then scrolls only as far
  // as it takes to show the whole form.
  useEffect(() => {
    const card = newCommentCard.current;
    if (!layout.newCommentPlaced || !card) return;
    card.querySelector('textarea')?.focus({ preventScroll: true });
    card.scrollIntoView({ block: 'nearest' });
  }, [layout.newCommentPlaced]);

  if (threads.length === 0 && !newComment) return null;

  // A card stays hidden until it is placed. An unmeasured card is placed
  // against a 120px estimate, which is shorter than a real one, so it lands on
  // top of its neighbour and then jumps clear. `visibility` keeps it
  // measurable while unpainted. A thread card also waits for its highlight, or
  // for the paint pass to report that it found none, so it doesn't stack at the
  // top first. The new-comment form waits for the layout to measure its
  // selection.
  const placed = (id: string) =>
    layout.measuredIds.has(id) && (layout.anchorTops.has(id) || unpainted.has(id));

  return (
    <div className="relative" style={{ height: layout.layerHeight }}>
      {newComment && (
        <RailCard
          id={NEW_COMMENT_ID}
          layout={layout}
          placed={layout.newCommentPlaced}
          nodeRef={newCommentCard}
          className="p-3 rounded-lg border border-line bg-surface shadow-md"
        >
          {newComment}
        </RailCard>
      )}
      {threads.map(({ thread, anchor }) => (
        <RailCard key={thread.id} id={thread.id} layout={layout} placed={placed(thread.id)}>
          <ThreadCard
            thread={thread}
            anchor={anchor}
            active={thread.id === activeThreadId}
            me={me}
            readOnly={readOnly}
            now={now}
            actions={actions}
            onSelect={onSelect}
            notFound={unpainted.has(thread.id)}
            collapsible
          />
        </RailCard>
      ))}
    </div>
  );
}

/**
 * One card's place in the rail. Its ref callback keeps one identity for the
 * card's life: a new callback on every render would make React detach and
 * reattach the ref each time, and registerCardRef updates state on both
 * paths, so that would loop forever.
 */
function RailCard({
  id,
  layout,
  placed,
  nodeRef,
  className = '',
  children,
}: {
  id: string;
  layout: MarginLayout;
  placed: boolean;
  /** Receives the card's element, for a caller that acts on the card. */
  nodeRef?: RefObject<HTMLDivElement | null>;
  className?: string;
  children: ReactNode;
}) {
  const { registerCardRef } = layout;
  const ref = useCallback(
    (node: HTMLDivElement | null) => {
      if (nodeRef) nodeRef.current = node;
      registerCardRef(id, node);
    },
    [id, registerCardRef, nodeRef],
  );
  return (
    <div
      ref={ref}
      className={`absolute left-0 right-0 ${className}`}
      style={{ top: layout.tops.get(id) ?? 0, visibility: placed ? undefined : 'hidden' }}
    >
      {children}
    </div>
  );
}
