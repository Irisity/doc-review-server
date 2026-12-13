import remarkFrontmatter from 'remark-frontmatter';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { visit } from 'unist-util-visit';
import type { SourceSpan } from '../format';

/** A link reference definition of a markdown document, with where it sits in the source. */
interface Definition {
  start: number;
  end: number;
  text: string;
}

/**
 * Gives the source to render for a run of a markdown `document`, given the
 * run's span in it. A removed markdown run renders on its own, so it needs
 * the document's link reference definitions, such as `[chart]: chart.png`, to
 * resolve its reference-style links and images. The result holds the
 * definitions that end at or before the run's start, then the run, then the
 * definitions that start at or after its end. The definitions keep their
 * document order, and a definition inside the run is not repeated.
 *
 * `document` is parsed once, as the markdown pipeline parses it. A line in a
 * fenced code block or in front matter is therefore no definition, and a
 * footnote definition is not one either.
 */
export function markdownRunSource(document: string): (span: SourceSpan) => string {
  const tree = unified()
    .use(remarkParse)
    .use(remarkFrontmatter, ['yaml', 'toml'])
    .use(remarkGfm)
    .parse(document);
  // Offsets in the tree leave out a leading byte-order mark.
  const bom = document.charCodeAt(0) === 0xfeff ? 1 : 0;
  const definitions: Definition[] = [];
  visit(tree, 'definition', (node) => {
    const from = node.position?.start.offset;
    const to = node.position?.end.offset;
    if (from === undefined || to === undefined) return;
    definitions.push({
      start: from + bom,
      end: to + bom,
      // A definition inside a block quote carries the quote's markers on its later lines,
      // and out of the quote they would end the definition.
      text: document.slice(from + bom, to + bom).replace(/\n[ \t]*(?:>[ \t]?)+/g, '\n'),
    });
  });
  return (span) => {
    const before = definitions.filter((definition) => definition.end <= span.start);
    const after = definitions.filter((definition) => definition.start >= span.end);
    return [
      before.map((definition) => definition.text).join('\n'),
      document.slice(span.start, span.end),
      after.map((definition) => definition.text).join('\n'),
    ]
      .filter((part, index) => index === 1 || part !== '')
      .join('\n\n');
  };
}
