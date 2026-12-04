import { useEffect, useState } from 'react';
import type { TocHeading } from '../components/TableOfContents';

/** How far below the window's top a heading counts as the one being read, in pixels. */
const READING_LINE = 140;

/**
 * The id of the heading whose section is at the top of the window: the last
 * heading above the reading line, or the first heading before the reader has
 * scrolled past any.
 */
export function useActiveHeading(headings: TocHeading[]): string | null {
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    let frame = 0;
    function update() {
      frame = 0;
      let current: string | null = headings[0]?.id ?? null;
      for (const heading of headings) {
        const element = document.getElementById(heading.id);
        if (element && element.getBoundingClientRect().top <= READING_LINE) current = heading.id;
      }
      setActive(current);
    }
    function onScroll() {
      if (!frame) frame = requestAnimationFrame(update);
    }
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [headings]);

  return active;
}
