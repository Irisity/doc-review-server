import { fromHtml } from 'hast-util-from-html';
import type { FormatPlugin } from '../format';
import { normalizeLineEndings } from '../line-endings';
import { sourceLines, sourceSpan } from '../source-span';
import { renderHtmlRevision, visibleText } from './render';

/**
 * The reading of a quote that an agent copied from an HTML source, such as
 * `12% & rising` for `<b>12%</b> &amp; rising`. The quote parses as an HTML
 * fragment, and its reading is the fragment's text.
 */
export function readHtmlQuote(quote: string): string[] {
  const reading = visibleText(fromHtml(quote, { fragment: true })).trim();
  return reading === quote ? [] : [reading];
}

export const htmlFormat: FormatPlugin = {
  name: 'html',
  normalize: normalizeLineEndings,
  render: renderHtmlRevision,
  sourceSpan,
  sourceLines,
  readQuote: readHtmlQuote,
};
