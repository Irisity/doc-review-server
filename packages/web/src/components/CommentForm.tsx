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

import { useContext, useEffect, useId, useState, type KeyboardEvent } from 'react';
import { MAX_COMMENT_BYTES } from '@doc-review/core';
import { commentBytes, mentionsAgent } from '../lib/comments';
import { DraftsContext } from '../lib/drafts';

interface Props {
  /** The field's visible label, such as "New comment" or "Reply". */
  label: string;
  /** The submit button's text, such as "Comment". */
  submitLabel: string;
  initialText?: string;
  /**
   * Where the Send to agent checkbox starts, or undefined for a form without
   * one, such as an edit. When it turns true while the form is open, the box
   * ticks, unless the reader has already ticked or unticked it by hand. The
   * box never unticks by itself.
   */
  initialSendToAgent?: boolean;
  /** Rejects with an error whose message the form shows; the text stays. */
  onSubmit: (body: string, sendToAgent: boolean) => Promise<void>;
  onCancel: () => void;
  /** Runs on the first change to the text, so the page can keep the selection. */
  onStartTyping?: () => void;
  autoFocus?: boolean;
  /**
   * Names the form among the page's drafts, such as `reply:<thread id>`. The
   * form keeps its unposted text there, and finds it again when it mounts.
   */
  draftKey?: string;
}

/**
 * A form for a comment's text: a new comment, a reply or an edit. It says
 * before posting when the text is over the server's limit. Ctrl+Enter or
 * Cmd+Enter posts, and Escape cancels.
 */
export function CommentForm({
  label,
  submitLabel,
  initialText = '',
  initialSendToAgent,
  onSubmit,
  onCancel,
  onStartTyping,
  autoFocus = false,
  draftKey,
}: Props) {
  const drafts = useContext(DraftsContext);
  const [restored] = useState(() => (draftKey ? drafts.get(draftKey) : undefined));
  const [text, setText] = useState(restored?.text ?? initialText);
  // Whether the reader has set the box by hand, so the page leaves it alone.
  const [chosen, setChosen] = useState(restored?.chosen ?? false);
  // A box that the reader never set can be unticked only because its default
  // was false. A restored draft whose default has turned true since then
  // ticks, as an open form does below.
  const [sendToAgent, setSendToAgent] = useState(
    restored
      ? restored.sendToAgent || (!restored.chosen && initialSendToAgent === true)
      : (initialSendToAgent ?? false),
  );
  // The agent's message can arrive while the form is open, such as when the
  // reader starts a reply while the agent writes its own. The reply then
  // directly follows the agent's message, so the box ticks as it would have
  // started. React's pattern for a prop change sets the state during render.
  const [seenDefault, setSeenDefault] = useState(initialSendToAgent);
  if (initialSendToAgent !== seenDefault) {
    setSeenDefault(initialSendToAgent);
    if (initialSendToAgent === true && !chosen) setSendToAgent(true);
  }
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const fieldId = useId();
  const checkboxId = useId();
  const limitId = useId();
  const tooLarge = commentBytes(text) > MAX_COMMENT_BYTES;
  const unchanged = text.trim() === initialText.trim();
  const blocked = sending || tooLarge || text.trim() === '' || (initialText !== '' && unchanged);

  // A restored draft has been typed already, so the page keeps its selection.
  useEffect(() => {
    if (restored && restored.text !== initialText) onStartTyping?.();
    // Only the draft found on mount counts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const keepDraft = (next: { text: string; sendToAgent: boolean; chosen?: boolean }) => {
    if (draftKey) drafts.set(draftKey, { chosen, ...next });
  };

  const dropDraft = () => {
    if (draftKey) drafts.delete(draftKey);
  };

  const handleChange = (next: string) => {
    if (text === initialText && next !== initialText) onStartTyping?.();
    // Typing @agent ticks the box; removing it leaves the box as it is.
    const send = mentionsAgent(next) && !mentionsAgent(text) ? true : sendToAgent;
    setSendToAgent(send);
    setText(next);
    keepDraft({ text: next, sendToAgent: send });
  };

  const cancel = () => {
    dropDraft();
    onCancel();
  };

  const handleSubmit = async () => {
    if (blocked) return;
    setSending(true);
    setError(null);
    try {
      await onSubmit(text, sendToAgent);
      dropDraft();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void handleSubmit();
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      // Only a fresh press. A held Escape must not carry on into cancelling.
      if (e.repeat) return;
      cancel();
    }
  };

  return (
    <div data-comment-form className="flex flex-col gap-2">
      <label htmlFor={fieldId} className="text-xs font-semibold text-ink-2">
        {label}
      </label>
      <textarea
        id={fieldId}
        value={text}
        rows={3}
        autoFocus={autoFocus}
        aria-describedby={tooLarge ? limitId : undefined}
        aria-invalid={tooLarge || undefined}
        placeholder="Write a comment"
        onChange={(e) => handleChange(e.target.value)}
        onKeyDown={handleKeyDown}
        className="w-full box-border px-2.5 py-2 rounded-md border border-line-input bg-page text-ink text-sm resize-y placeholder:text-muted"
      />
      {tooLarge && (
        <p id={limitId} className="m-0 text-xs text-notice-ink">
          This text is over the 10 KB limit for a comment. Shorten it to post it.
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
      <div className="flex flex-wrap items-center gap-2">
        {initialSendToAgent !== undefined && (
          <span className="flex items-center gap-2">
            <input
              id={checkboxId}
              type="checkbox"
              checked={sendToAgent}
              onChange={(e) => {
                setSendToAgent(e.target.checked);
                setChosen(true);
                keepDraft({ text, sendToAgent: e.target.checked, chosen: true });
              }}
              className="w-4 h-4 m-0 accent-primary"
            />
            <label htmlFor={checkboxId}>Send to agent</label>
          </span>
        )}
        <span className="ml-auto flex gap-2">
          <button
            type="button"
            onClick={cancel}
            className="px-3 py-1.5 rounded-md border border-line-input bg-surface text-ink text-[13px]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={blocked}
            onClick={() => void handleSubmit()}
            className="px-3 py-1.5 rounded-md border border-primary bg-primary text-white text-[13px] font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {submitLabel}
          </button>
        </span>
      </div>
    </div>
  );
}
