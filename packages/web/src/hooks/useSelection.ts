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

import { useCallback, useEffect, useRef, useState } from 'react';
import { resolveSelection, type SelectionInfo } from '../lib/selection-resolver';

/**
 * Track the reader's selection in the document in `containerRef`. A mouse
 * selection commits on the primary button's release, and the page opens the
 * comment form for it.
 *
 * A locked selection stays while the reader writes their comment: releases
 * elsewhere and Escape outside the form leave it alone. `clearSelection`
 * unlocks it.
 */
export function useSelection(containerRef: React.RefObject<HTMLElement | null>) {
  const [selection, setSelection] = useState<SelectionInfo | null>(null);
  const lockedRef = useRef(false);

  const clearSelection = useCallback(() => {
    lockedRef.current = false;
    setSelection(null);
    window.getSelection()?.removeAllRanges();
  }, []);

  const lockSelection = useCallback(() => {
    lockedRef.current = true;
  }, []);

  useEffect(() => {
    const handleMouseUp = (e: MouseEvent) => {
      // Only the primary button selects. A secondary press opens a menu, and
      // a middle press pastes or scrolls.
      if (e.button !== 0) return;
      if (lockedRef.current) return;
      if ((e.target as Element)?.closest?.('[data-comment-form]')) return;
      if ((e.target as Element)?.closest?.('[data-preserve-selection]')) return;
      if (!containerRef.current) return;
      setSelection(resolveSelection(containerRef.current));
    };

    // An Escape pressed in a comment field belongs to that field: the form
    // acts on it on keydown, and clearing the selection too would close the
    // form along with the editor the key was meant for. Asked in the capture
    // phase on window, before any handler runs and can stop the event, and
    // kept across auto-repeats until the key comes up.
    let escapeOwned = false;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // A fresh press starts over, in case the last one's release went to
      // another window.
      if (!e.repeat) escapeOwned = false;
      const target = e.target as Element | null;
      const inCommentField =
        target?.tagName === 'TEXTAREA' &&
        target.closest?.('[data-comment-form], [data-card-editor]') != null;
      escapeOwned = escapeOwned || inCommentField;
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (escapeOwned) {
        escapeOwned = false;
        return;
      }
      if (lockedRef.current) return;
      setSelection(null);
      window.getSelection()?.removeAllRanges();
    };

    document.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('keyup', handleKeyUp);
    return () => {
      document.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('keyup', handleKeyUp);
    };
  }, [containerRef]);

  return { selection, clearSelection, lockSelection };
}
