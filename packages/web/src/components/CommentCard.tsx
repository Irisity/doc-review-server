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

import { useContext, useEffect, useState } from 'react';
import type { CommentEntry, Me } from '../lib/api';
import { formatRevisionTime } from '../lib/revision-time';
import { authorName } from '../lib/comments';
import { CommentForm } from './CommentForm';
import { DraftsContext } from '../lib/drafts';

interface Props {
  comment: CommentEntry;
  me: Me | null;
  /** Whether the signed-in person may edit and delete this comment now. */
  changeable: boolean;
  now: Date;
  /** Rejects with an error whose message the card shows. */
  onEdit: (body: string) => Promise<void>;
  /** Rejects with an error whose message the card shows. */
  onDelete: () => Promise<void>;
  /** Cuts the text to its first three lines, for a collapsed thread card. */
  clamped?: boolean;
  /**
   * Hears whether the comment's edit form is open. The card also reports
   * false when it unmounts. The callback must keep one identity, because
   * each new one is called again.
   */
  onEditingChange?: (commentId: string, editing: boolean) => void;
}

/**
 * One comment or reply: who wrote it and when, whether it went to the agent,
 * and its text. The text is reviewer text, so it renders as text and never as
 * HTML or links.
 */
export function CommentCard({
  comment,
  me,
  changeable,
  now,
  onEdit,
  onDelete,
  clamped = false,
  onEditingChange,
}: Props) {
  const drafts = useContext(DraftsContext);
  const editDraft = `edit:${comment.id}`;
  // An edit the reader was writing when the page loaded another revision opens again.
  const [editing, setEditing] = useState(() => drafts.has(editDraft));
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { author } = comment;
  const { id } = comment;
  useEffect(() => {
    onEditingChange?.(id, editing);
    return () => onEditingChange?.(id, false);
  }, [id, editing, onEditingChange]);
  const mine = me !== null && author.kind === 'human' && author.id === me.id;

  const remove = async () => {
    setError(null);
    try {
      await onDelete();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setConfirmingDelete(false);
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <span className="font-semibold">{mine ? 'You' : authorName(author)}</span>
        <time dateTime={comment.createdAt} className="text-muted">
          {formatRevisionTime(comment.createdAt, now)}
        </time>
        {comment.updatedAt !== comment.createdAt && <span className="text-muted">edited</span>}
        {comment.sentToAgent && (
          <span className="ml-auto px-1.5 py-px rounded-full bg-accent-soft text-link text-[11px] font-semibold">
            Sent to agent
          </span>
        )}
      </div>
      {editing ? (
        <div data-card-editor>
          <CommentForm
            label="Edit comment"
            submitLabel="Save"
            initialText={comment.body}
            autoFocus
            draftKey={editDraft}
            onSubmit={async (body) => {
              await onEdit(body);
              setEditing(false);
            }}
            onCancel={() => setEditing(false)}
          />
        </div>
      ) : (
        <p
          className={`m-0 leading-normal whitespace-pre-wrap break-words ${
            clamped ? 'line-clamp-3' : ''
          }`}
        >
          {comment.body}
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="m-0 px-2.5 py-2 rounded-md border border-notice-line bg-notice-bg text-notice-ink text-xs"
        >
          {error}
        </p>
      )}
      {changeable && !editing && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {confirmingDelete ? (
            <>
              <span>Delete this comment?</span>
              <button
                type="button"
                onClick={() => void remove()}
                className="font-semibold text-notice-ink underline"
              >
                Delete
              </button>
              <button
                type="button"
                onClick={() => setConfirmingDelete(false)}
                className="text-link underline"
              >
                Keep it
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setEditing(true);
                }}
                className="text-link underline"
              >
                Edit
              </button>
              <button
                type="button"
                onClick={() => setConfirmingDelete(true)}
                className="text-link underline"
              >
                Delete
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
