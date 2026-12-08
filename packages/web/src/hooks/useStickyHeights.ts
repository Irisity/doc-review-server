import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * Keeps two CSS variables on the root element in step with the page's sticky
 * bars, which wrap and grow with notices:
 *
 * - `--top-bar-height` is the height of the top bar. The side panel and the
 *   document header stick just below it.
 * - `--sticky-height` adds the document header. Headings and changes scroll to
 *   just below it.
 *
 * `index.css` gives both variables a default for the first paint. The hook
 * also returns `--sticky-height` as a number, for the outline's reading line.
 *
 * The caller must:
 *
 * - attach `setTopBar` and `setDocumentHeader` as the two bars' refs;
 * - render `<StickyHeightsProbe measure={measure} />` after the document
 *   header and before the document. A render can change the header and scroll
 *   the document at once, and the probe measures the header before the
 *   document's layout effect scrolls. A ResizeObserver only reports the new
 *   height after that scroll.
 *
 * The hook removes the variables again when either bar unmounts.
 */
export function useStickyHeights(): {
  setTopBar: (element: HTMLElement | null) => void;
  setDocumentHeader: (element: HTMLElement | null) => void;
  measure: () => void;
  stickyHeight: number;
} {
  const [topBar, setTopBar] = useState<HTMLElement | null>(null);
  const [documentHeader, setDocumentHeader] = useState<HTMLElement | null>(null);
  const [stickyHeight, setStickyHeight] = useState(0);
  const bars = useRef<{ topBar: HTMLElement; documentHeader: HTMLElement } | null>(null);

  // getBoundingClientRect keeps fractions, which offsetHeight rounds away. A
  // rounded top bar height would leave a hairline gap above the document header.
  const measure = useCallback(() => {
    if (!bars.current) return;
    const top = bars.current.topBar.getBoundingClientRect().height;
    const both = top + bars.current.documentHeader.getBoundingClientRect().height;
    const root = window.document.documentElement.style;
    root.setProperty('--top-bar-height', `${top}px`);
    root.setProperty('--sticky-height', `${both}px`);
    setStickyHeight(both);
  }, []);

  useEffect(() => {
    if (!topBar || !documentHeader) return;
    bars.current = { topBar, documentHeader };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(topBar);
    observer.observe(documentHeader);
    return () => {
      observer.disconnect();
      bars.current = null;
      const root = window.document.documentElement.style;
      root.removeProperty('--top-bar-height');
      root.removeProperty('--sticky-height');
    };
  }, [topBar, documentHeader, measure]);

  return { setTopBar, setDocumentHeader, measure, stickyHeight };
}

/**
 * Measures the sticky bars after every render. React runs the layout effects
 * of earlier siblings first, so the probe must come before the document in
 * the tree for its measurement to land before the document scrolls.
 */
export function StickyHeightsProbe({ measure }: { measure: () => void }): null {
  useLayoutEffect(measure);
  return null;
}
