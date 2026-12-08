import { act, render, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StickyHeightsProbe, useStickyHeights } from './useStickyHeights';

/**
 * A ResizeObserver stand-in that reports a resize only for an element it
 * observes, and only until it is disconnected.
 */
function fakeResizeObserver() {
  const observers: { callback: () => void; observed: Set<Element> }[] = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private readonly entry: { callback: () => void; observed: Set<Element> };
      constructor(callback: () => void) {
        this.entry = { callback, observed: new Set() };
        observers.push(this.entry);
      }
      observe(element: Element) {
        this.entry.observed.add(element);
      }
      disconnect() {
        this.entry.observed.clear();
      }
    },
  );
  return {
    resize(element: Element) {
      for (const { callback, observed } of observers) if (observed.has(element)) callback();
    },
  };
}

/** An element whose height a test sets, since jsdom lays nothing out. */
function bar(height: number): { element: HTMLElement; height: number } {
  const element = window.document.createElement('div');
  const handle = { element, height };
  element.getBoundingClientRect = () => ({ height: handle.height }) as DOMRect;
  return handle;
}

const variable = (name: string) => window.document.documentElement.style.getPropertyValue(name);

/** The hook with both bars attached. */
function withBars(topHeight: number, headerHeight: number) {
  const topBar = bar(topHeight);
  const documentHeader = bar(headerHeight);
  const hook = renderHook(() => useStickyHeights());
  act(() => {
    hook.result.current.setTopBar(topBar.element);
    hook.result.current.setDocumentHeader(documentHeader.element);
  });
  return { ...hook, topBar, documentHeader };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useStickyHeights', () => {
  it('publishes the height of the top bar and of both bars together', () => {
    fakeResizeObserver();

    const { result } = withBars(56.6, 90);

    expect(variable('--top-bar-height')).toBe('56.6px');
    expect(variable('--sticky-height')).toBe('146.6px');
    expect(result.current.stickyHeight).toBe(146.6);
  });

  it('follows a resize of the top bar', () => {
    const observer = fakeResizeObserver();
    const { topBar } = withBars(57, 90);

    // A notice opens in the top bar.
    topBar.height = 95;
    act(() => observer.resize(topBar.element));

    expect(variable('--top-bar-height')).toBe('95px');
    expect(variable('--sticky-height')).toBe('185px');
  });

  it('follows a resize of the document header', () => {
    const observer = fakeResizeObserver();
    const { result, documentHeader } = withBars(57, 90);

    // The banner about newer revisions opens at the foot of the header.
    documentHeader.height = 127;
    act(() => observer.resize(documentHeader.element));

    expect(variable('--top-bar-height')).toBe('57px');
    expect(variable('--sticky-height')).toBe('184px');
    expect(result.current.stickyHeight).toBe(184);
  });

  it('measures again when the probe renders, without waiting for a resize', () => {
    fakeResizeObserver();
    const { result, documentHeader } = withBars(57, 90);

    documentHeader.height = 134;
    render(<StickyHeightsProbe measure={result.current.measure} />);

    expect(variable('--sticky-height')).toBe('191px');
  });

  it('sets nothing until both bars exist', () => {
    fakeResizeObserver();
    const { result } = renderHook(() => useStickyHeights());

    act(() => result.current.setTopBar(bar(57).element));

    expect(variable('--top-bar-height')).toBe('');
    expect(variable('--sticky-height')).toBe('');
  });

  it('removes the heights when a bar goes away, and stops following resizes', () => {
    const observer = fakeResizeObserver();
    const { result, topBar } = withBars(57, 90);

    act(() => result.current.setDocumentHeader(null));
    topBar.height = 95;
    act(() => observer.resize(topBar.element));

    expect(variable('--top-bar-height')).toBe('');
    expect(variable('--sticky-height')).toBe('');
  });
});
