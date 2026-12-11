// Runs in headless Chromium for the text-parity test. It reads a rendered
// document's text the way the web client does: prepare the HTML as the page
// does for the document's format, put it in the page, and walk the visible
// text nodes.
import { pageHtml } from '../src/lib/render-revision';
import { getVisibleTextContent } from '../src/lib/visible-text';

declare global {
  interface Window {
    visibleTextOf(html: string, format: string): string;
  }
}

window.visibleTextOf = (html: string, format: string): string => {
  const container = document.getElementById('document');
  if (!container) throw new Error('The parity page has no #document element.');
  container.innerHTML = pageHtml(html, format);
  return getVisibleTextContent(container);
};
