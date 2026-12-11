import { find, html } from 'property-information';

/**
 * The `data-*` attributes that the review page writes or reads on the
 * document's elements. A document must not carry any of them, because the
 * page's code reads some of them from any element, as `closest()` does. A
 * test of the web client checks that this list covers every `data-*` name the
 * page uses.
 */
export const RESERVED_DATA_PREFIXES: readonly string[] = [
  'data-src-',
  'data-diff-',
  'data-mdr-',
  'data-comment-',
];

/** The reserved `data-*` names that no prefix in `RESERVED_DATA_PREFIXES` covers. */
export const RESERVED_DATA_NAMES: readonly string[] = [
  'data-selection-mark',
  'data-active',
  'data-thread-id',
  'data-diagram-index',
  'data-preserve-selection',
  'data-card-editor',
  'data-toc-panel',
  'data-font',
  'data-testid',
  // The page sets the theme on the element in place of an HTML document's
  // `html` element, so the document's own value never shows.
  'data-theme',
];

/**
 * Whether the review page reserves the attribute `name`, such as
 * `data-comment-ids`. `name` must be lower case, as HTML attribute names are
 * once parsed.
 */
export function isReservedDataAttribute(name: string): boolean {
  return (
    RESERVED_DATA_NAMES.includes(name) ||
    RESERVED_DATA_PREFIXES.some((prefix) => name.startsWith(prefix))
  );
}

/**
 * The attribute name of a hast property for a `data-*` attribute, such as
 * `data-comment-ids` for `dataCommentIds`, or null for any other property.
 */
export function dataAttributeName(property: string): string | null {
  if (!/^data[A-Z0-9-]/.test(property)) return null;
  return find(html, property).attribute;
}
