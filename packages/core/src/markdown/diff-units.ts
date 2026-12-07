import type { Element, ElementContent, Root, RootContent } from 'hast';
import type { DiffUnit, SourceSpan } from '../format';
import { visibleText } from './rendered-text';

type Node = Root | RootContent | ElementContent;

function hasClass(element: Element, name: string): boolean {
  const className = element.properties?.className;
  return Array.isArray(className) && className.includes(name);
}

function firstElement(node: Element, tagName: string): Element | undefined {
  for (const child of node.children) {
    if (child.type !== 'element') continue;
    if (child.tagName === tagName) return child;
    const found = firstElement(child, tagName);
    if (found) return found;
  }
  return undefined;
}

/** The kind of a top-level block and how the diff compares it, as `DiffUnit` describes. */
function describe(element: Element): Pick<DiffUnit, 'kind' | 'compare'> {
  if (element.tagName === 'pre') {
    const code = firstElement(element, 'code');
    if (code && hasClass(code, 'language-mermaid')) return { kind: 'diagram', compare: 'whole' };
    return { kind: 'code', compare: 'lines' };
  }
  const table = element.tagName === 'table' ? element : firstElement(element, 'table');
  if (table) {
    const row = firstElement(table, 'tr');
    const columns = row?.children.filter((cell) => cell.type === 'element').length ?? 0;
    return { kind: `table:${columns}`, compare: 'words' };
  }
  if (hasClass(element, 'doc-frontmatter')) return { kind: 'frontmatter', compare: 'words' };
  if (hasClass(element, 'doc-html-comment')) return { kind: 'html-comment', compare: 'words' };
  return { kind: element.tagName, compare: 'words' };
}

/**
 * The source span that `node` and everything under it cover, or null when
 * none of them has a position. Offsets in the tree leave out a leading
 * byte-order mark, so `bom` adds it back.
 */
function spanOf(node: Node, bom: number): SourceSpan | null {
  let start = Infinity;
  let end = -Infinity;
  const visit = (current: Node) => {
    const from = current.position?.start.offset;
    const to = current.position?.end.offset;
    if (from !== undefined && to !== undefined) {
      start = Math.min(start, from + bom);
      end = Math.max(end, to + bom);
    }
    if ('children' in current) for (const child of current.children) visit(child);
  };
  visit(node);
  return start <= end ? { start, end } : null;
}

/**
 * The top-level blocks of a rendered markdown revision, which its diff with
 * another revision compares. Each top-level element of `tree` gives one unit.
 *
 * - `tree` must come from rendering `source`.
 * - A block with no position of its own or under it takes the source between
 *   its neighbours, so every unit has a span.
 */
export function markdownDiffUnits(tree: Root, source: string): DiffUnit[] {
  const bom = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  const units: DiffUnit[] = [];
  const traced: boolean[] = [];
  let offset = 0;
  for (const child of tree.children) {
    const length = visibleText(child).length;
    if (child.type === 'element') {
      const span = spanOf(child, bom);
      units.push({
        ...describe(child),
        span: span ?? { start: 0, end: 0 },
        start: offset,
        end: offset + length,
      });
      traced.push(span !== null);
    }
    offset += length;
  }
  units.forEach((unit, index) => {
    if (traced[index]) return;
    const before = units.slice(0, index).findLast((_, i) => traced[i]);
    const after = units.slice(index + 1).find((_, i) => traced[index + 1 + i]);
    unit.span = { start: before?.span.end ?? 0, end: after?.span.start ?? source.length };
  });
  return units;
}
