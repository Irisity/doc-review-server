import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NEW_COMMENT_ID, useMarginLayout } from './useMarginLayout';

/** An element at `top` pixels from the top of the window, since jsdom lays nothing out. */
function at<T extends HTMLElement>(element: T, top: number): T {
  element.getBoundingClientRect = () => new DOMRect(0, top, 100, 20);
  return element;
}

/** A card whose height a test sets, and changes without a resize report. */
function card(height: number) {
  const element = document.createElement('div');
  const handle = { element, height };
  Object.defineProperty(element, 'offsetHeight', { get: () => handle.height });
  return handle;
}

/**
 * A page that holds thread t1's highlight at the top and a selection's
 * highlight 300px down.
 */
function page() {
  const root = at(document.createElement('div'), 0);
  const prose = document.createElement('div');
  const highlight = at(document.createElement('mark'), 0);
  highlight.dataset.commentIds = 't1';
  const selection = at(document.createElement('span'), 300);
  selection.dataset.selectionMark = '';
  prose.append(highlight, selection);
  root.append(prose);
  return root;
}

interface Props {
  ids: string[];
  activeId: string | null;
  newCommentKey: string | null;
}

describe('useMarginLayout', () => {
  it('places the form for a new comment beside its selection when a card above it shrank unreported', () => {
    const root = page();
    const t1 = card(1000);
    const hook = renderHook(
      ({ ids, activeId, newCommentKey }: Props) =>
        useMarginLayout(root, ids, activeId, 0, newCommentKey),
      { initialProps: { ids: ['t1'], activeId: 't1', newCommentKey: null } as Props },
    );
    act(() => hook.result.current.registerCardRef('t1', t1.element));

    // The active card collapses as the selection opens the form, and the
    // ResizeObserver hasn't reported it yet.
    t1.height = 100;
    hook.rerender({ ids: [NEW_COMMENT_ID, 't1'], activeId: NEW_COMMENT_ID, newCommentKey: 'k' });
    act(() => hook.result.current.registerCardRef(NEW_COMMENT_ID, card(50).element));

    expect(hook.result.current.newCommentPlaced).toBe(true);
    expect(hook.result.current.tops.get(NEW_COMMENT_ID)).toBe(300);
  });
});
