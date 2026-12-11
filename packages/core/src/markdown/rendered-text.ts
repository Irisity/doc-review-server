import type { Element, ElementContent, Root, RootContent, Text } from 'hast';
import type { RenderedText, TracedBlock } from '../format';
import { align, type AlignOptions, type Trace } from './align';

/**
 * Elements whose text a reader never sees. The browser's visible-text walk in
 * `packages/web/src/lib/visible-text.ts` skips the same elements, and the two
 * lists must stay equal.
 */
export const HIDDEN_TEXT_TAGS: ReadonlySet<string> = new Set([
  'style',
  'script',
  'noscript',
  'template',
  'title',
  'desc',
  'defs',
  'metadata',
]);

type Node = Root | RootContent | ElementContent;

/** The rest of a source line that holds only spaces and tabs, with its line break. */
const LINE_END = /[ \t]*\n/y;
/** A line that holds only indentation and block quote markers, with its line break. */
const BLANK_LINE = /[ \t>]*\n/y;

interface Piece {
  value: string;
  /** How to trace the piece, or null when it can't be traced. */
  options: AlignOptions | null;
}

function isHidden(node: Node): boolean {
  return node.type === 'element' && HIDDEN_TEXT_TAGS.has(node.tagName.toLowerCase());
}

function isElement(node: ElementContent): node is Element {
  return node.type === 'element';
}

function hasClass(element: Element, name: string): boolean {
  const className = element.properties?.className;
  return Array.isArray(className) && className.includes(name);
}

/**
 * The concatenated visible text under `node`. The rendered text of a tree is
 * the visible text of its root, so each top-level block takes up exactly its
 * own visible text there.
 */
export function visibleText(node: Node): string {
  if (node.type === 'text') return node.value;
  if (isHidden(node) || !('children' in node)) return '';
  return node.children.map((child) => visibleText(child)).join('');
}

/**
 * Builds the rendered text of a hast tree and traces it to the source.
 *
 * Offsets in the tree leave out a leading byte-order mark, as micromark
 * counts them, so this adds it back. The trace then indexes `source` itself.
 */
class RenderedTextBuilder {
  private readonly pieces: Piece[] = [];
  /** The length of the rendered text so far. */
  private length = 0;
  private readonly blocks: TracedBlock[] = [];
  private readonly diagrams: TracedBlock[] = [];
  private readonly source: string;
  private readonly bom: number;

  constructor(source: string) {
    this.source = source;
    this.bom = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  }

  private push(piece: Piece): void {
    this.pieces.push(piece);
    this.length += piece.value.length;
  }

  private start(node: Node): number | undefined {
    const offset = node.position?.start.offset;
    return offset === undefined ? undefined : offset + this.bom;
  }

  private end(node: Node): number | undefined {
    const offset = node.position?.end.offset;
    return offset === undefined ? undefined : offset + this.bom;
  }

  /**
   * Visit `node`, given the nearest known start and end of its ancestors and
   * the end of its previous sibling.
   */
  visit(
    node: Node,
    ancestors: Element[],
    outer: { start?: number; end: number },
    previousEnd?: number,
  ): void {
    if (isHidden(node)) return;
    if (node.type === 'text') {
      this.visitText(node, ancestors, outer, previousEnd);
      return;
    }
    if (node.type !== 'element') {
      this.visitChildren(node, ancestors, outer);
      return;
    }
    const textStart = this.length;
    if (!this.visitContainer(node, ancestors)) this.visitChildren(node, ancestors, outer);
    this.recordBlock(node, textStart);
  }

  /** Record where an annotated block or a diagram's code block sits in both texts. */
  private recordBlock(element: Element, textStart: number): void {
    const { dataSrcStart, dataSrcEnd } = element.properties ?? {};
    if (dataSrcStart !== undefined && dataSrcEnd !== undefined) {
      this.blocks.push({
        span: { start: Number(dataSrcStart), end: Number(dataSrcEnd) },
        start: textStart,
        end: this.length,
      });
    }
    const code = element.tagName === 'pre' ? element.children.find(isElement) : undefined;
    if (code?.tagName === 'code' && hasClass(code, 'language-mermaid')) {
      const start = this.start(element);
      const end = this.end(element);
      if (start !== undefined && end !== undefined) {
        this.diagrams.push({ span: { start, end }, start: textStart, end: this.length });
      }
    }
  }

  private visitChildren(
    node: Node,
    ancestors: Element[],
    outer: { start?: number; end: number },
  ): void {
    if (!('children' in node)) return;
    const inner = {
      start: this.start(node) ?? outer.start,
      end: this.end(node) ?? outer.end,
    };
    const childAncestors = node.type === 'element' ? [...ancestors, node] : ancestors;
    let siblingEnd: number | undefined;
    for (const child of node.children) {
      this.visit(child, childAncestors, inner, siblingEnd);
      siblingEnd = this.end(child);
    }
  }

  private visitText(
    node: Text,
    ancestors: Element[],
    outer: { start?: number; end: number },
    previousEnd?: number,
  ): void {
    const value = node.value;
    const parent = ancestors.at(-1);
    const inlineCode = parent?.tagName === 'code' && ancestors.at(-2)?.tagName !== 'pre';
    const start = this.start(node);
    const bound = this.end(node) ?? outer.end;
    const options = {
      bound,
      literal: inlineCode,
      newlineAsSpace: inlineCode,
    };
    if (start !== undefined) {
      let from = start;
      // An inline code span's text has the span's own position, backticks
      // included, and the renderer strips one padding space on each side.
      if (inlineCode && this.source[from] === '`') {
        while (this.source[from] === '`') from++;
        const c = this.source[from];
        if ((c === ' ' || c === '\n') && value[0] !== c) from++;
      }
      this.push({
        value,
        options: { ...options, from, lineStart: false, listMarkers: false },
      });
      return;
    }
    // The text's own start was lost, usually where the renderer merged it with
    // a line break it generated. Those generated line breaks lead the text and
    // have no source, and the rest starts at the next source line. The
    // previous sibling, such as a code block, may end before the line break
    // that ends its last line, so the search starts after that line break.
    const generated = /^\n*/.exec(value)![0].length;
    if (generated > 0) this.push({ value: value.slice(0, generated), options: null });
    let from = previousEnd ?? outer.start;
    if (from !== undefined && generated > 0) {
      LINE_END.lastIndex = from;
      if (LINE_END.exec(this.source)) from = LINE_END.lastIndex;
    }
    this.push({
      value: value.slice(generated),
      options: from === undefined ? null : { ...options, from, lineStart: true, listMarkers: true },
    });
  }

  /**
   * Trace an element whose text nodes carry no position of their own, but
   * which has a position that covers them: a fenced or indented code block,
   * a frontmatter block, or a rendered HTML comment. Returns false for any
   * other element.
   */
  private visitContainer(element: Element, ancestors: Element[]): boolean {
    const codeBlock = element.tagName === 'code' && ancestors.at(-1)?.tagName === 'pre';
    const frontmatter = element.tagName === 'div' && hasClass(element, 'doc-frontmatter');
    const htmlComment = element.tagName === 'span' && hasClass(element, 'doc-html-comment');
    if (!codeBlock && !frontmatter && !htmlComment) return false;
    const value = visibleText(element);
    const start = this.start(element);
    const end = this.end(element);
    if (start === undefined || end === undefined) {
      this.push({ value, options: null });
      return true;
    }
    const source = this.source;
    let from = start;
    let lineStart = true;
    if (htmlComment) {
      // The body follows `<!--`. A multi-line body drops the spaces and the
      // line break that follow the delimiter.
      from = start + 4;
      if (hasClass(element, 'doc-html-comment--pre')) {
        const skipped = /^[ \t]*\n?/.exec(source.slice(from, end))![0];
        from += skipped.length;
        lineStart = skipped.endsWith('\n');
      } else {
        lineStart = false;
      }
    } else if (/^(?:```|~~~|---|\+\+\+)/.test(source.slice(start, start + 3))) {
      // A fenced block's text starts on the line after its opening fence.
      const newline = source.indexOf('\n', start);
      from = newline === -1 || newline >= end ? end : newline + 1;
      // A code block drops one blank line that directly follows the fence.
      BLANK_LINE.lastIndex = from;
      if (codeBlock && BLANK_LINE.exec(source) && BLANK_LINE.lastIndex <= end) {
        from = BLANK_LINE.lastIndex;
      }
    }
    // An indented code block ends before the line break after its last line,
    // and its text ends with that line break.
    const bound = codeBlock && source[end] === '\n' ? end + 1 : end;
    this.push({
      value,
      options: {
        from,
        bound,
        lineStart,
        listMarkers: false,
        literal: true,
        newlineAsSpace: false,
      },
    });
    return true;
  }

  build(): RenderedText {
    const text = this.pieces.map((piece) => piece.value).join('');
    const trace: Trace = {
      start: new Int32Array(text.length).fill(-1),
      end: new Int32Array(text.length).fill(-1),
    };
    let base = 0;
    for (const piece of this.pieces) {
      if (piece.options) align(this.source, piece.value, piece.options, trace, base);
      base += piece.value.length;
    }
    // Blocks are recorded as their elements close, so a parent follows its
    // children. Source order puts the parent first.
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
 * The rendered text of a hast tree, which is what a browser's visible-text
 * walk reads from the same document, traced to `source`.
 *
 * `tree` must come from rendering `source`.
 */
export function buildRenderedText(tree: Root, source: string): RenderedText {
  const builder = new RenderedTextBuilder(source);
  builder.visit(tree, [], { start: 0, end: source.length });
  return builder.build();
}
