import type { FormatPlugin, RenderContext, RenderedRevision } from '../format';
import { normalizeLineEndings } from '../line-endings';
import { sourceLines, sourceSpan } from '../source-span';
import { HIDDEN_COMMENT_PREFIXES } from './hidden-comment-prefixes';
import { renderMarkdownTree, type RenderOptions } from './pipeline';
import { buildRenderedText } from './rendered-text';
import { markdownDiffUnits } from './diff-units';
import { quoteReadings } from '../anchoring/readings';

/**
 * The options every revision renders with. The server and the browser must
 * render the same text, so no reader can change them.
 */
export const MARKDOWN_RENDER_OPTIONS: Readonly<RenderOptions> = {
  allowFrontmatter: true,
  renderHtmlComments: true,
  hiddenCommentPrefixes: [...HIDDEN_COMMENT_PREFIXES],
};

/**
 * Render a whole markdown revision, and trace its rendered text to the source.
 * Links resolve against `context.path`. Without a path, relative links stay as
 * written. Local images take their addresses from `context.imageUrl`.
 */
export function renderMarkdownRevision(source: string, context?: RenderContext): RenderedRevision {
  const { html, tree, images } = renderMarkdownTree(source, context?.path, {
    ...MARKDOWN_RENDER_OPTIONS,
    imageUrl: context?.imageUrl,
  });
  return {
    html,
    rendered: buildRenderedText(tree, source),
    units: markdownDiffUnits(tree, source),
    css: '',
    fonts: [],
    images,
  };
}

export const markdownFormat: FormatPlugin = {
  name: 'markdown',
  normalize: normalizeLineEndings,
  render: renderMarkdownRevision,
  sourceSpan,
  sourceLines,
  readQuote: quoteReadings,
};
