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

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';

import { useSelection } from './useSelection';
import type { SelectionInfo } from '../lib/selection-resolver';

vi.mock('../lib/selection-resolver', () => ({
  resolveSelection: vi.fn(),
}));

import { resolveSelection } from '../lib/selection-resolver';

const mockResolve = vi.mocked(resolveSelection);

const INFO: SelectionInfo = {
  text: 'selected text',
  contextBefore: '',
  contextAfter: '',
  offset: 0,
};

let result: { current: ReturnType<typeof useSelection> };
const hook = () => result.current;

/**
 * A real mouseup always carries a button, and the hook reads it: only the
 * primary button commits or clears a selection.
 */
function mouseUp(button = 0, target: EventTarget = document) {
  act(() => {
    target.dispatchEvent(new MouseEvent('mouseup', { button, bubbles: true }));
  });
}

beforeEach(() => {
  mockResolve.mockReturnValue(INFO);
  // Stable ref object, like the useRef the app passes — a fresh object per
  // render would re-run the hook's listener effect.
  const containerRef = { current: document.body };
  ({ result } = renderHook(() => useSelection(containerRef)));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('useSelection', () => {
  it('opens the selection immediately on mouseup', () => {
    mouseUp();
    expect(hook().selection).toEqual(INFO);
  });

  it('leaves a committed selection alone on a secondary or middle release', () => {
    mouseUp();
    mockResolve.mockReturnValue(null);
    mouseUp(2);
    mouseUp(1);
    expect(hook().selection).toEqual(INFO);
  });

  it('clears an unlocked selection when a later release selects nothing', () => {
    mouseUp();
    mockResolve.mockReturnValue(null);
    mouseUp();
    expect(hook().selection).toBeNull();
  });

  it('keeps a locked selection when a later release selects something else', () => {
    mouseUp();
    act(() => hook().lockSelection());
    mockResolve.mockReturnValue({ ...INFO, text: 'other text' });
    mouseUp();
    expect(hook().selection).toEqual(INFO);
  });

  it('ignores a release inside the comment form', () => {
    mouseUp();
    const form = document.createElement('div');
    form.setAttribute('data-comment-form', '');
    const button = document.createElement('button');
    form.appendChild(button);
    document.body.appendChild(form);
    try {
      mockResolve.mockReturnValue(null);
      mouseUp(0, button);
      expect(hook().selection).toEqual(INFO);
    } finally {
      form.remove();
    }
  });

  it('takes a new selection after clearSelection unlocks', () => {
    mouseUp();
    act(() => hook().lockSelection());
    act(() => hook().clearSelection());
    expect(hook().selection).toBeNull();
    mouseUp();
    expect(hook().selection).toEqual(INFO);
  });
});

describe('useSelection Escape', () => {
  function escapeDown(target: EventTarget = document.body) {
    act(() => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
  }
  function escapeUp(target: EventTarget = document.body) {
    act(() => {
      target.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', bubbles: true }));
    });
  }

  it('clears the selection on a press and release', () => {
    mouseUp();
    escapeDown();
    escapeUp();
    expect(hook().selection).toBeNull();
  });

  it('leaves a locked selection alone, so a written comment survives', () => {
    mouseUp();
    act(() => hook().lockSelection());
    escapeDown();
    escapeUp();
    expect(hook().selection).toEqual(INFO);
  });

  it('leaves the selection to a comment field the key went down in', () => {
    // The form acts on Escape itself, on keydown. Clearing here as well
    // closed the form twice over.
    mouseUp();
    const form = document.createElement('div');
    form.setAttribute('data-comment-form', '');
    const field = document.createElement('textarea');
    form.appendChild(field);
    document.body.appendChild(form);
    try {
      escapeDown(field);
      escapeUp(field);
      expect(hook().selection).toEqual(INFO);
    } finally {
      form.remove();
    }
  });

  it('still clears from a button in the form, which has no Escape of its own', () => {
    mouseUp();
    const form = document.createElement('div');
    form.setAttribute('data-comment-form', '');
    const button = document.createElement('button');
    form.appendChild(button);
    document.body.appendChild(form);
    try {
      escapeDown(button);
      escapeUp(button);
      expect(hook().selection).toBeNull();
    } finally {
      form.remove();
    }
  });
});
