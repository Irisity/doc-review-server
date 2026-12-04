import { MARKDOWN_RENDER_OPTIONS } from '../markdown/plugin';
import { renderMarkdownTree } from '../markdown/pipeline';
import { buildRenderedText } from '../markdown/rendered-text';

/**
 * The plain readings of a quote that may hold markdown, as an agent writes a
 * hint when it copies the new text from the edited file. Each reading is text
 * a reader could see in the rendered revision:
 *
 * 1. The quote rendered as markdown on its own, so `**bold** [link](url)`
 *    reads as `bold link`.
 * 2. The quote with every character that looks like inline formatting
 *    dropped. It covers a quote that starts or stops inside emphasis, such
 *    as `**Status: draft`, which no rendering of the quote alone can pair.
 *
 * Either reading may equal the quote, and duplicates are left out.
 */
export function quoteReadings(quote: string): string[] {
  const readings = [renderedReading(quote), guessedReading(quote)];
  return readings.filter((reading, i) => readings.indexOf(reading) === i);
}

function renderedReading(quote: string): string {
  const options = { ...MARKDOWN_RENDER_OPTIONS, allowFrontmatter: false };
  const { tree } = renderMarkdownTree(quote, undefined, options);
  return buildRenderedText(tree, quote).text.trim();
}

/**
 * The quote without the characters that look like inline formatting: links
 * reduced to their text, backticks and `~~` dropped, and each `*` or `_` that
 * isn't between two spaces or, for `_`, between two word characters.
 */
function guessedReading(quote: string): string {
  const linked = quote.replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1').replace(/~~|`/g, '');
  let out = '';
  for (let i = 0; i < linked.length; i++) {
    const c = linked[i];
    if (c === '*' || c === '_') {
      const before = i > 0 ? linked[i - 1] : ' ';
      const after = i < linked.length - 1 ? linked[i + 1] : ' ';
      const spaced = /\s/.test(before) && /\s/.test(after);
      const inWord = c === '_' && /\w/.test(before) && /\w/.test(after);
      if (!spaced && !inWord) continue;
    }
    out += c;
  }
  return out.trim();
}
