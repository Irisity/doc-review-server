import { afterEach } from 'vitest';

// The text-parity test runs in Node and drives a real browser, so it has no
// DOM here. Everything below is for the tests that run in jsdom.
if (typeof window !== 'undefined') {
  const { cleanup } = await import('@testing-library/react');

  // jsdom lays nothing out, so it has no scrollIntoView. The page calls it to
  // move to a heading, and a test only needs the call not to throw.
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
  // jsdom's own scrollTo only reports that it isn't implemented.
  window.scrollTo = () => {};
  // jsdom lays nothing out, so it has no ResizeObserver. The comment cards
  // measure themselves with one, and a test only needs the calls not to throw.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
    document.documentElement.className = '';
    delete document.documentElement.dataset.font;
  });
}
