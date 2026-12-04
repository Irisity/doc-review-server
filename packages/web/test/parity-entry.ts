// Runs in headless Chromium for the text-parity test. It reads a rendered
// document's text the way the web client does: highlight the code, sanitize
// the HTML with DOMPurify, put it in the page, and walk the visible text nodes.
import { highlightCode } from '../src/lib/highlight';
import { sanitizeRenderedMarkdown } from '../src/lib/sanitize-html';
import { getVisibleTextContent } from '../src/lib/visible-text';

declare global {
  interface Window {
    visibleTextOf(html: string): string;
  }
}

window.visibleTextOf = (html: string): string => {
  const container = document.getElementById('document');
  if (!container) throw new Error('The parity page has no #document element.');
  container.innerHTML = sanitizeRenderedMarkdown(highlightCode(html));
  return getVisibleTextContent(container);
};
