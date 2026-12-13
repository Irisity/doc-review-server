import type { Element, ElementContent, Properties, Root, RootContent, Text } from 'hast';
import { fromHtml } from 'hast-util-from-html';
import { toHtml } from 'hast-util-to-html';
import rehypeSanitize from 'rehype-sanitize';
import { unified } from 'unified';
import type {
  DiffUnit,
  RenderContext,
  RenderedRevision,
  RenderedText,
  SourceSpan,
  TracedBlock,
} from '../format';
import { localImages } from '../images';
import { align, type Trace } from '../markdown/align';
import { HIDDEN_TEXT_TAGS } from '../markdown/rendered-text';
import { rewriteLocalUrls } from '../markdown/rewriteLocalUrls';
import { dataAttributeName, isReservedDataAttribute } from './reserved-attributes';
import { finishSanitizing, htmlSanitizeSchema } from './sanitize';

/** The class of the element that holds the document in place of `html`. */
export const ROOT_CLASS = 'doc-html-root';
/** The class of the element that holds the document's body in place of `body`. */
export const BODY_CLASS = 'doc-html-body';
/**
 * The attribute that marks each element that is one diff unit. The page
 * finds the units by it, because an HTML document's units are its innermost
 * blocks and not the top-level elements that a markdown document's units are.
 */
export const DIFF_UNIT_ATTRIBUTE = 'data-diff-unit';

type Node = Root | RootContent | ElementContent;

/**
 * Elements that lay out as blocks. An HTML document's diff units are the
 * innermost of them, as the design's diff units of an HTML document describe.
 */
const BLOCK_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'caption',
  'dd',
  'details',
  'div',
  'dl',
  'dt',
  'figcaption',
  'figure',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hgroup',
  'hr',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'summary',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'ul',
  'svg',
]);

/** Blocks that are one unit with everything inside them, whatever they hold. */
const WHOLE_UNIT_TAGS = new Set(['pre', 'tr', 'svg', 'hr']);

/**
 * Blocks that carry their source span as `data-src-start` and `data-src-end`,
 * as in a markdown document, besides every diff unit.
 */
const SOURCE_SPAN_TAGS = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'li',
  'blockquote',
  'pre',
  'ul',
  'ol',
  'table',
]);

function isElement(node: Node): node is Element {
  return node.type === 'element';
}

function hasClass(element: Element, name: string): boolean {
  const className = element.properties?.className;
  return Array.isArray(className) && className.includes(name);
}

function isHidden(node: Node): boolean {
  return isElement(node) && HIDDEN_TEXT_TAGS.has(node.tagName.toLowerCase());
}

function isDiagram(element: Element): boolean {
  if (element.tagName !== 'pre') return false;
  const code = element.children.find(isElement);
  return code?.tagName === 'code' && hasClass(code, 'language-mermaid');
}

/** The element named `tagName` among `nodes`, or undefined. */
function childElement(nodes: readonly Node[], tagName: string): Element | undefined {
  return nodes.find((node): node is Element => isElement(node) && node.tagName === tagName);
}

/** `element` as a `div` with `className` added, keeping its attributes, children and position. */
function asDiv(
  element: Element | undefined,
  className: string,
  children: ElementContent[],
): Element {
  const properties: Properties = { ...element?.properties };
  const existing = Array.isArray(properties.className) ? properties.className : [];
  properties.className = [className, ...existing];
  return { type: 'element', tagName: 'div', properties, children, position: element?.position };
}

/**
 * Turn each `pre` element with the class `mermaid` into a `pre` that holds a
 * `code` element with the class `language-mermaid`, which is how a markdown
 * document's diagrams render. The diagram code of the page and of core then
 * serves both formats.
 */
function wrapMermaid(tree: Root | Element): void {
  for (const child of tree.children) {
    if (!isElement(child)) continue;
    if (child.tagName === 'pre' && hasClass(child, 'mermaid')) {
      child.children = [
        {
          type: 'element',
          tagName: 'code',
          properties: { className: ['language-mermaid'] },
          children: child.children,
          position: child.position,
        },
      ];
      continue;
    }
    wrapMermaid(child);
  }
}

/**
 * Strip the newlines that start the text of each `pre` element. The parser
 * drops the first newline of a `pre`, and the browser drops one more when it
 * parses the rendered HTML, so a `pre` that starts with a newline would read
 * differently on the server and in the browser. The position of the text
 * moves past every newline at its start in the source, and the text node goes
 * when nothing is left of it. `source` must be the text the tree came from.
 */
function trimPreNewlines(parent: Root | Element, source: string): void {
  for (const child of parent.children) {
    if (!isElement(child)) continue;
    trimPreNewlines(child, source);
    if (child.tagName !== 'pre') continue;
    const first = child.children[0];
    if (first?.type !== 'text') continue;
    const trimmed = first.value.replace(/^\n+/, '');
    if (trimmed === first.value) continue;
    first.value = trimmed;
    const start = first.position?.start;
    if (start?.offset !== undefined) {
      let lead = 0;
      while (source[start.offset + lead] === '\n') lead += 1;
      first.position = {
        start: { line: start.line + lead, column: 1, offset: start.offset + lead },
        end: first.position!.end,
      };
    }
    if (trimmed === '') child.children.shift();
  }
}

/**
 * Drop every reserved `data-*` attribute from the elements under `parent`.
 * The page reads these attributes, so a document must not carry them. This
 * runs before the local link rewriter writes the reserved attributes that
 * core itself sets.
 */
function dropReservedAttributes(parent: Root | Element): void {
  for (const child of parent.children) {
    if (!isElement(child)) continue;
    for (const key of Object.keys(child.properties ?? {})) {
      const name = dataAttributeName(key);
      if (name !== null && isReservedDataAttribute(name)) delete child.properties[key];
    }
    dropReservedAttributes(child);
  }
}

// Node and every browser provide `URL`, but this package's type check leaves
// out the libraries that declare it, so this declares the part used here.
declare class URL {
  constructor(input: string);
  readonly protocol: string;
  readonly hostname: string;
  readonly href: string;
}

/**
 * The address of a Google Fonts stylesheet that `href` names, or null when it
 * names anything else. These are the only stylesheets from outside a
 * document that the page loads, as the design says. The URL parser strips
 * the tabs and newlines that a browser ignores in an address, so the
 * returned address is the one the browser would load.
 */
function fontsAddress(href: string): string | null {
  try {
    const url = new URL(href);
    return url.protocol === 'https:' && url.hostname === 'fonts.googleapis.com' ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Whether `@media` can wrap `condition` without the condition reaching past
 * its own prelude: it holds no brace, semicolon, backslash, quote or comment,
 * and its parentheses and brackets pair up in order.
 */
function wrappableMedia(condition: string): boolean {
  if (/[{};\\"']|\/\*/.test(condition)) return false;
  const closers: Record<string, string> = { '(': ')', '[': ']' };
  const open: string[] = [];
  for (const character of condition) {
    if (character in closers) open.push(closers[character]);
    else if (character === ')' || character === ']') {
      if (open.pop() !== character) return false;
    }
  }
  return open.length === 0;
}

/**
 * The document's CSS and the Google Fonts stylesheets it links, in source
 * order. The CSS joins the text of every `style` element, inline SVGs'
 * included, because a browser applies each of them to the whole document.
 * A `style` element with a `media` attribute other than `all` keeps its
 * condition as an `@media` rule around its text. One whose `media` holds a
 * brace, a semicolon, a backslash, a quote or a comment, or brackets that do
 * not pair up, contributes nothing, so it cannot swallow the style elements
 * after it.
 */
function documentStyles(node: Node): { css: string; fonts: string[] } {
  const css: string[] = [];
  const fonts: string[] = [];
  const seen = new Set<string>();
  const visit = (current: Node) => {
    if (isElement(current) && current.tagName === 'style') {
      const text = current.children
        .map((child) => (child.type === 'text' ? child.value : ''))
        .join('');
      const media = current.properties.media;
      const condition = typeof media === 'string' ? media.trim() : '';
      if (condition === '' || condition.toLowerCase() === 'all') css.push(text);
      else if (wrappableMedia(condition)) css.push(`@media ${condition} {\n${text}\n}`);
      return;
    }
    if (isElement(current) && current.tagName === 'link') {
      const rel = current.properties.rel;
      const href = current.properties.href;
      const stylesheet =
        Array.isArray(rel) && rel.some((word) => String(word).toLowerCase() === 'stylesheet');
      const address = stylesheet && typeof href === 'string' ? fontsAddress(href) : null;
      if (address !== null && !seen.has(address)) {
        seen.add(address);
        fonts.push(address);
      }
      return;
    }
    if ('children' in current) for (const child of current.children) visit(child);
  };
  visit(node);
  return { css: css.join('\n'), fonts };
}

/**
 * The document's tree as the page shows it: the body's content inside two
 * `div` elements that stand for `html` and `body`, with the `head` dropped
 * and the document's own reserved `data-*` attributes gone. `parsed` must be
 * the tree that `fromHtml` built from `source`, because `trimPreNewlines`
 * reads offsets in `source`.
 */
function documentTree(parsed: Root, source: string): Root {
  const html = childElement(parsed.children, 'html');
  const body = html && childElement(html.children, 'body');
  const bodyDiv = asDiv(body, BODY_CLASS, body?.children ?? []);
  const root: Root = { type: 'root', children: [asDiv(html, ROOT_CLASS, [bodyDiv])] };
  trimPreNewlines(root, source);
  dropReservedAttributes(root);
  wrapMermaid(root);
  return root;
}

/**
 * The visible text under `node`, as the browser's visible-text walk reads it.
 * The reading of a quote uses this function too, so a quote matches the
 * rendered text.
 */
export function visibleText(node: Node): string {
  if (node.type === 'text') return node.value;
  if (isHidden(node) || !('children' in node)) return '';
  return node.children.map((child) => visibleText(child)).join('');
}

/** Whether `element` holds a block element anywhere inside it. */
function holdsBlock(element: Element): boolean {
  return element.children.some(
    (child) =>
      isElement(child) && !isHidden(child) && (BLOCK_TAGS.has(child.tagName) || holdsBlock(child)),
  );
}

/**
 * Whether `element` holds visible text of its own, outside every block
 * inside it.
 */
function holdsOwnText(element: Element): boolean {
  return element.children.some((child) => {
    if (child.type === 'text') return child.value.trim() !== '';
    if (!isElement(child) || isHidden(child)) return false;
    if (BLOCK_TAGS.has(child.tagName)) return false;
    return holdsBlock(child) ? holdsOwnText(child) : visibleText(child).trim() !== '';
  });
}

/**
 * The innermost blocks under `element`, in document order. A block that holds
 * no block, or that holds text of its own beside blocks, is one unit with
 * everything inside it, so no two units overlap.
 */
function unitElements(element: Element, units: Element[]): void {
  const whole =
    WHOLE_UNIT_TAGS.has(element.tagName) || !holdsBlock(element) || holdsOwnText(element);
  if (whole) {
    if (BLOCK_TAGS.has(element.tagName) || visibleText(element).trim() !== '') units.push(element);
    return;
  }
  for (const child of element.children) {
    if (isElement(child) && !isHidden(child)) unitElements(child, units);
  }
}

/** The kind of a unit and how the diff compares it, as `DiffUnit` describes. */
function describe(element: Element): Pick<DiffUnit, 'kind' | 'compare'> {
  if (isDiagram(element)) return { kind: 'diagram', compare: 'whole' };
  if (element.tagName === 'pre') return { kind: 'code', compare: 'lines' };
  if (element.tagName === 'svg') return { kind: 'svg', compare: 'whole' };
  if (element.tagName === 'tr') {
    const cells = element.children.filter(
      (child) => isElement(child) && (child.tagName === 'td' || child.tagName === 'th'),
    );
    return { kind: `tr:${cells.length}`, compare: 'words' };
  }
  return { kind: element.tagName, compare: 'words' };
}

/** The source span that `node` and everything under it cover, or null when nothing has a position. */
function spanOf(node: Node): SourceSpan | null {
  let start = Infinity;
  let end = -Infinity;
  const visit = (current: Node) => {
    const from = current.position?.start.offset;
    const to = current.position?.end.offset;
    if (from !== undefined && to !== undefined) {
      start = Math.min(start, from);
      end = Math.max(end, to);
    }
    if ('children' in current) for (const child of current.children) visit(child);
  };
  visit(node);
  return start <= end ? { start, end } : null;
}

/**
 * The start tag of `element`, without the attributes that the page writes or
 * that must stay unique, such as `id`. `tags` holds the tags already built,
 * so each element serializes once.
 */
function startTag(element: Element, tags: Map<Element, string>): string {
  const known = tags.get(element);
  if (known !== undefined) return known;
  const properties: Properties = { ...element.properties };
  delete properties.id;
  delete properties.dataSrcStart;
  delete properties.dataSrcEnd;
  delete properties.dataDiffUnit;
  const html = toHtml({ ...element, properties, children: [] });
  const tag = html.slice(0, html.lastIndexOf('</'));
  tags.set(element, tag);
  return tag;
}

/**
 * Builds the rendered text of an HTML document's tree. Every text node keeps
 * its position in the source, so each traces on its own, with character
 * references tracing to the whole reference.
 */
class HtmlTextBuilder {
  private readonly pieces: { value: string; from?: number; bound?: number }[] = [];
  private length = 0;
  /** Where each element's text starts and ends in the rendered text. */
  readonly ranges = new Map<Element, { start: number; end: number }>();
  private readonly blocks: TracedBlock[] = [];
  private readonly diagrams: TracedBlock[] = [];

  private readonly source: string;

  constructor(source: string) {
    this.source = source;
  }

  visit(node: Node): void {
    if (isHidden(node)) return;
    if (node.type === 'text') {
      this.visitText(node);
      return;
    }
    if (!('children' in node)) return;
    const start = this.length;
    for (const child of node.children) this.visit(child);
    if (!isElement(node)) return;
    this.ranges.set(node, { start, end: this.length });
    const { dataSrcStart, dataSrcEnd } = node.properties ?? {};
    if (dataSrcStart !== undefined && dataSrcEnd !== undefined) {
      this.blocks.push({
        span: { start: Number(dataSrcStart), end: Number(dataSrcEnd) },
        start,
        end: this.length,
      });
    }
    if (isDiagram(node)) {
      const span = spanOf(node);
      if (span) this.diagrams.push({ span, start, end: this.length });
    }
  }

  private visitText(node: Text): void {
    const from = node.position?.start.offset;
    const bound = node.position?.end.offset;
    this.pieces.push({ value: node.value, from, bound });
    this.length += node.value.length;
  }

  build(): RenderedText {
    const text = this.pieces.map((piece) => piece.value).join('');
    const trace: Trace = {
      start: new Int32Array(text.length).fill(-1),
      end: new Int32Array(text.length).fill(-1),
    };
    let base = 0;
    for (const piece of this.pieces) {
      if (piece.from !== undefined && piece.bound !== undefined) {
        align(
          this.source,
          piece.value,
          {
            from: piece.from,
            bound: piece.bound,
            lineStart: false,
            listMarkers: false,
            literal: false,
            newlineAsSpace: false,
            skipTags: true,
          },
          trace,
          base,
        );
      }
      base += piece.value.length;
    }
    const order = (a: TracedBlock, b: TracedBlock) => a.start - b.start || b.end - a.end;
    return {
      text,
      sourceStart: trace.start,
      sourceEnd: trace.end,
      blocks: this.blocks.sort(order),
      diagrams: this.diagrams.sort(order),
    };
  }
}

/**
 * The diff units of the tree, with the element of each. Each unit's span is
 * its element's, or the source between its neighbours when nothing in it has
 * a position.
 */
function diffUnits(
  root: Element,
  elements: readonly Element[],
  ranges: ReadonlyMap<Element, { start: number; end: number }>,
  source: string,
): DiffUnit[] {
  const parents = new Map<Element, { ancestors: Element[]; parent: number }>();
  const tags = new Map<Element, string>();
  let count = 0;
  const walk = (element: Element, ancestors: Element[], parent: number) => {
    parents.set(element, { ancestors, parent });
    const index = count;
    count += 1;
    for (const child of element.children) {
      if (isElement(child)) walk(child, [...ancestors, element], index);
    }
  };
  walk(root, [], -1);
  const spans = elements.map((element) => spanOf(element));
  return elements.map((element, index): DiffUnit => {
    const range = ranges.get(element) ?? { start: 0, end: 0 };
    let span = spans[index];
    if (!span) {
      const before = spans.slice(0, index).findLast((s) => s !== null);
      const after = spans.slice(index + 1).find((s) => s !== null);
      span = { start: before?.end ?? 0, end: after?.start ?? source.length };
    }
    const held = parents.get(element);
    return {
      ...describe(element),
      span,
      start: range.start,
      end: range.end,
      context: (held?.ancestors ?? []).map((ancestor) => startTag(ancestor, tags)),
      parent: held?.parent ?? -1,
    };
  });
}

/** Write each block's source span after sanitizing, so a document cannot forge one. */
function annotate(root: Root, units: ReadonlySet<Element>): void {
  const visit = (element: Element) => {
    const span =
      SOURCE_SPAN_TAGS.has(element.tagName) || units.has(element) ? spanOf(element) : null;
    const properties: Properties = { ...element.properties };
    if (span && element.position) {
      properties.dataSrcStart = String(span.start);
      properties.dataSrcEnd = String(span.end);
    }
    if (units.has(element)) properties.dataDiffUnit = '';
    element.properties = properties;
    for (const child of element.children) if (isElement(child)) visit(child);
  };
  for (const child of root.children) if (isElement(child)) visit(child);
}

/**
 * Render an HTML revision, as the design's rendering of an HTML document
 * describes. Links resolve against `context.path`. Without a path, relative
 * links stay as written. Local images take their addresses from
 * `context.imageUrl`.
 */
export function renderHtmlRevision(source: string, context?: RenderContext): RenderedRevision {
  const processor = unified()
    .use(rewriteLocalUrls, { filePath: context?.path })
    .use(rehypeSanitize, htmlSanitizeSchema);
  const parsed = fromHtml(source);
  const { css, fonts } = documentStyles(parsed);
  const tree = processor.runSync(documentTree(parsed, source)) as Root;
  finishSanitizing(tree);
  const images = localImages(tree, context?.imageUrl);
  const root = tree.children.find(isElement);
  const body = root?.children.find(isElement);
  const elements: Element[] = [];
  if (body) unitElements(body, elements);
  annotate(tree, new Set(elements));
  const builder = new HtmlTextBuilder(source);
  builder.visit(tree);
  const units = root ? diffUnits(root, elements, builder.ranges, source) : [];
  return { html: toHtml(tree), rendered: builder.build(), units, css, fonts, images };
}
