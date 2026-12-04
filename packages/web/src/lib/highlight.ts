import rehypeHighlight from 'rehype-highlight';
import rehypeParse from 'rehype-parse';
import rehypeStringify from 'rehype-stringify';
import { unified } from 'unified';

const processor = unified()
  .use(rehypeParse, { fragment: true })
  // Only a fence that names its language gets highlighted, so a plain fence
  // never gets a guessed language. Mermaid stays plain text, because the
  // diagram renderer reads the fence's text.
  .use(rehypeHighlight, { detect: false, plainText: ['mermaid'] })
  .use(rehypeStringify);

/**
 * Highlight the code blocks in rendered HTML. It wraps tokens in `hljs-*`
 * spans and adds no text, so the visible text stays the server's.
 *
 * The input must be HTML that a format plugin rendered. The output still
 * needs the browser's sanitizer before it reaches the page.
 */
export function highlightCode(html: string): string {
  return String(processor.processSync(html));
}
