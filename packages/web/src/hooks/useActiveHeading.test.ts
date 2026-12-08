import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { TocHeading } from '../components/TableOfContents';
import { useActiveHeading } from './useActiveHeading';

const HEADINGS: TocHeading[] = [
  { id: 'goals', text: 'Goals', level: 2 },
  { id: 'phases', text: 'Phases', level: 2 },
  { id: 'risks', text: 'Risks', level: 2 },
];

/** Puts each heading in the page at the given distance from the window's top. */
function placeHeadings(tops: Record<string, number>) {
  for (const [id, top] of Object.entries(tops)) {
    const element = window.document.createElement('h2');
    element.id = id;
    element.getBoundingClientRect = () => ({ top }) as DOMRect;
    window.document.body.append(element);
  }
}

afterEach(() => {
  window.document.body.replaceChildren();
});

describe('useActiveHeading', () => {
  it('picks the last heading at or above the line 32 pixels below the sticky bars', () => {
    // With 150 pixels of sticky bars, the reading line sits at 182.
    placeHeadings({ goals: 100, phases: 182, risks: 183 });

    const { result } = renderHook(() => useActiveHeading(HEADINGS, 150));

    expect(result.current).toBe('phases');
  });

  it('moves the reading line when the sticky bars change height, without a scroll', () => {
    placeHeadings({ goals: 100, phases: 182, risks: 183 });
    const { result, rerender } = renderHook(({ sticky }) => useActiveHeading(HEADINGS, sticky), {
      initialProps: { sticky: 150 },
    });

    rerender({ sticky: 100 });

    expect(result.current).toBe('goals');
  });

  it('picks the first heading before the reader has scrolled past any', () => {
    placeHeadings({ goals: 300, phases: 600, risks: 900 });

    const { result } = renderHook(() => useActiveHeading(HEADINGS, 150));

    expect(result.current).toBe('goals');
  });
});
