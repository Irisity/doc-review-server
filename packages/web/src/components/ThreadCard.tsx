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

import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { CommentAnchor, CommentThread, Me } from '../lib/api';
import { AgentProgressContext } from '../lib/agent-progress';
import {
  agentLine,
  authorName,
  canChange,
  originalQuote,
  replyGoesToAgentByDefault,
} from '../lib/comments';
import { CommentCard } from './CommentCard';
import { CommentForm } from './CommentForm';
import { DraftsContext } from '../lib/drafts';

/** The writes a thread card makes. Each rejects with an error whose message the card shows. */
export interface ThreadActions {
  reply: (threadId: string, body: string, sentToAgent: boolean) => Promise<void>;
  edit: (commentId: string, body: string) => Promise<void>;
  remove: (commentId: string) => Promise<void>;
  setState: (threadId: string, state: 'open' | 'resolved') => Promise<void>;
}

export interface ThreadCardProps {
  thread: CommentThread;
  /** The thread's anchor on the revision in view. */
  anchor: CommentAnchor;
  active: boolean;
  me: Me | null;
  /**
   * A closed review takes no comments, so the card shows no forms, and of
   * its actions only Resolve or Reopen.
   */
  readOnly: boolean;
  now: Date;
  actions: ThreadActions;
  onSelect: (threadId: string) => void;
  /** Set when the page can't find the thread's quote in the revision in view. */
  notFound?: boolean;
  /**
   * Lets the card shrink while it is not active, as described on ThreadCard.
   * The rail sets it, because its cards share the height beside the text.
   */
  collapsible?: boolean;
}

/** What a thread that waits for the agent says about it. */
const AGENT_LINES = {
  replying: 'The agent has the comment and is writing a reply.',
  waiting: "Sent to the agent, which hasn't picked it up yet.",
  away: "Waiting for the agent. It isn't watching this review now.",
} as const;

/** How much of the quote a card's accessible name holds. */
const ANCHOR_LABEL_MAX = 60;

/**
 * A comment thread: the text it is on, its comments, a reply form, and
 * Resolve or Reopen. Edit and Delete show only on the signed-in person's own
 * comments, and only while nobody has replied after them.
 *
 * A collapsible card collapses while it is not active, unless it holds an open
 * reply or edit form. A collapsed card shows the first lines of its quote and
 * of its first comment, a button that opens the whole thread, and Resolve or
 * Reopen. A click anywhere else on the card opens it too.
 */
export function ThreadCard({
  thread,
  anchor,
  active,
  me,
  readOnly,
  now,
  actions,
  onSelect,
  notFound = false,
  collapsible = false,
}: ThreadCardProps) {
  const drafts = useContext(DraftsContext);
  const agent = agentLine(thread, useContext(AgentProgressContext));
  const replyDraft = `reply:${thread.id}`;
  // A reply the reader was writing when the page loaded another revision opens again.
  const [replying, setReplying] = useState(() => drafts.has(replyDraft));
  const [error, setError] = useState<string | null>(null);
  const [editingIds, setEditingIds] = useState<ReadonlySet<string>>(new Set());
  const onEditingChange = useCallback((commentId: string, editing: boolean) => {
    setEditingIds((prev) => {
      if (prev.has(commentId) === editing) return prev;
      const next = new Set(prev);
      if (editing) next.add(commentId);
      else next.delete(commentId);
      return next;
    });
  }, []);
  const expanded = !collapsible || active || replying || editingIds.size > 0;
  const section = useRef<HTMLElement | null>(null);
  // The button that opens a collapsed card goes away as the card opens, so
  // the focus moves to the card. Otherwise the focus falls to the page.
  const focusOnOpen = useRef(false);
  useEffect(() => {
    if (!expanded || !focusOnOpen.current) return;
    focusOnOpen.current = false;
    section.current?.focus({ preventScroll: true });
  }, [expanded]);
  const original = originalQuote(thread);
  const quote = anchor.status === 'orphaned' ? original : anchor.quote;
  const anchorLabel =
    quote.length > ANCHOR_LABEL_MAX ? `${quote.slice(0, ANCHOR_LABEL_MAX)}...` : quote;
  const resolved = thread.state === 'resolved';
  const entries = expanded ? [thread, ...thread.replies] : [thread];
  const replies = thread.replies.length;

  const changeState = async () => {
    setError(null);
    try {
      await actions.setState(thread.id, resolved ? 'open' : 'resolved');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <section
      ref={section}
      tabIndex={-1}
      aria-label={`Comment by ${authorName(thread.author)} on "${anchorLabel}"`}
      aria-current={active ? 'true' : undefined}
      data-thread-id={thread.id}
      onClick={() => onSelect(thread.id)}
      className={`rounded-lg border bg-surface shadow-sm ${
        active ? 'border-[var(--thread-line)] shadow-md' : 'border-line'
      } ${resolved ? 'opacity-80' : ''} ${expanded ? '' : 'cursor-pointer'}`}
    >
      <div className="px-3 py-2.5 border-b border-line-soft rounded-t-lg bg-[var(--quote-bg)] flex flex-col gap-1">
        <blockquote
          className={`m-0 font-[family-name:var(--doc-font)] italic text-[13px] text-ink-2 break-words ${
            expanded ? '' : 'line-clamp-2'
          }`}
        >
          {quote}
        </blockquote>
        {anchor.status !== 'orphaned' && anchor.quote !== original && (
          <p className="m-0 text-xs text-muted break-words">
            Originally on: <q className="italic">{original}</q>
          </p>
        )}
        {(anchor.status === 'moved' || resolved || notFound) && (
          <p className="m-0 flex flex-wrap gap-1.5 text-[11px] font-semibold">
            {anchor.status === 'moved' && (
              <span
                title="The text this comment was on changed, so the comment may no longer fit it."
                className="px-1.5 rounded-full bg-notice-bg text-notice-ink"
              >
                Moved
              </span>
            )}
            {resolved && (
              <span className="px-1.5 rounded-full bg-open-bg text-open-ink">
                Resolved{thread.resolvedBy ? ` by ${authorName(thread.resolvedBy)}` : ''}
              </span>
            )}
            {notFound && (
              <span className="px-1.5 rounded-full bg-page-alt text-ink-2">
                Not found on the page
              </span>
            )}
          </p>
        )}
      </div>
      {entries.map((entry, position) => (
        <div
          key={entry.id}
          className={`px-3 py-3 ${position > 0 ? 'border-t border-line-soft' : ''}`}
        >
          <CommentCard
            comment={entry}
            me={me}
            changeable={expanded && !readOnly && canChange(thread, entry, position, me)}
            clamped={!expanded}
            now={now}
            onEdit={(body) => actions.edit(entry.id, body)}
            onDelete={() => actions.remove(entry.id)}
            onEditingChange={onEditingChange}
          />
        </div>
      ))}
      {agent && (
        <p
          aria-live="polite"
          className="m-0 px-3 py-2 border-t border-line-soft flex items-center gap-2 text-xs text-muted"
        >
          <span
            aria-hidden="true"
            className={`w-2 h-2 rounded-full flex-none ${
              agent === 'replying'
                ? 'bg-primary animate-pulse'
                : agent === 'waiting'
                  ? 'bg-line-input'
                  : 'bg-notice-line'
            }`}
          />
          {AGENT_LINES[agent]}
        </p>
      )}
      {!readOnly && replying && (
        <div className="px-3 py-3 border-t border-line-soft">
          <CommentForm
            label="Reply"
            submitLabel="Reply"
            initialSendToAgent={replyGoesToAgentByDefault(thread)}
            autoFocus
            draftKey={replyDraft}
            onSubmit={async (body, sentToAgent) => {
              await actions.reply(thread.id, body, sentToAgent);
              setReplying(false);
            }}
            onCancel={() => setReplying(false)}
          />
        </div>
      )}
      {error && (
        <p
          role="alert"
          className="mx-3 mb-2 px-2.5 py-2 rounded-md border border-notice-line bg-notice-bg text-notice-ink text-xs"
        >
          {error}
        </p>
      )}
      {!expanded && (
        <div className="flex items-center gap-2 px-3 py-2 border-t border-line-soft">
          <button
            type="button"
            onClick={() => (focusOnOpen.current = true)}
            className="p-0 border-0 bg-transparent text-link text-[13px] underline"
          >
            {replies === 0
              ? 'Open the thread'
              : `Show ${replies} ${replies === 1 ? 'reply' : 'replies'}`}
          </button>
          <button
            type="button"
            // Resolving needs no open thread, so the click stops here and
            // leaves the card collapsed and the page where it is.
            onClick={(event) => {
              event.stopPropagation();
              void changeState();
            }}
            className="ml-auto px-2 py-0.5 rounded-md border border-line-input bg-surface text-ink text-[13px]"
          >
            {resolved ? 'Reopen' : 'Resolve'}
          </button>
        </div>
      )}
      {expanded && !replying && (
        <div
          role="group"
          aria-label="Thread actions"
          className="flex gap-2 px-3 py-2.5 border-t border-line-soft"
        >
          {!readOnly && (
            <button
              type="button"
              onClick={() => setReplying(true)}
              className="px-2.5 py-1 rounded-md border border-line-input bg-surface text-ink text-[13px]"
            >
              Reply
            </button>
          )}
          <button
            type="button"
            onClick={() => void changeState()}
            className="px-2.5 py-1 rounded-md border border-line-input bg-surface text-ink text-[13px]"
          >
            {resolved ? 'Reopen' : 'Resolve'}
          </button>
        </div>
      )}
    </section>
  );
}
