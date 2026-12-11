import { DIFF_UNIT_ATTRIBUTE, browserTrimUrl, isReservedDataAttribute } from '@doc-review/core';
import DOMPurify, { type DOMPurify as Purifier } from 'dompurify';

/**
 * The reserved `data-*` attributes that core writes on an HTML document's
 * elements after its own sanitizing. Every other reserved attribute comes
 * from the document, so it goes.
 */
const CORE_ATTRIBUTES = new Set([
  'data-src-start',
  'data-src-end',
  DIFF_UNIT_ATTRIBUTE,
  'data-mdr-local-md',
  'data-mdr-fragment',
  'data-mdr-line',
  'data-mdr-local-other',
]);

let purifier: Purifier | undefined;

/**
 * Whether an image address names a host: it starts with `//`, or it has a
 * scheme other than `data:`. The function trims the address as
 * `browserTrimUrl` does, and reads `\` as `/`, as a browser does.
 */
function loadsFromOutside(address: string): boolean {
  const url = browserTrimUrl(address);
  if (/^[\\/]{2}/.test(url)) return true;
  return /^[a-z][a-z0-9+.-]*:/i.test(url) && !/^data:/i.test(url);
}

/**
 * A DOMPurify of its own, because its hook must not run when the page
 * sanitizes a markdown document.
 */
function documentPurifier(): Purifier {
  if (purifier) return purifier;
  purifier = DOMPurify(window);
  purifier.addHook('uponSanitizeAttribute', (node, data) => {
    const name = data.attrName;
    if (name.startsWith('data-') && isReservedDataAttribute(name) && !CORE_ATTRIBUTES.has(name)) {
      data.keepAttr = false;
    }
    // An image may hold only a `data:` address or a relative path, so a
    // reader's browser contacts no host while it shows a revision.
    if (
      name === 'src' &&
      node.nodeName.toLowerCase() === 'img' &&
      loadsFromOutside(data.attrValue)
    ) {
      data.keepAttr = false;
    }
    // A `use` element may draw only an element of the document.
    if ((name === 'href' || name === 'xlink:href') && node.nodeName.toLowerCase() === 'use') {
      if (!data.attrValue.startsWith('#')) data.keepAttr = false;
    }
  });
  return purifier;
}

/**
 * The second sanitizing of an HTML document's rendered HTML, as
 * `sanitizeRenderedMarkdown` is for markdown. The HTML plugin in core is the
 * first, and the two allowlists must agree, or the browser's text differs
 * from the server's. This one adds inline SVG and keeps the document's own
 * `data-*` attributes, except the reserved ones.
 */
export function sanitizeRenderedHtml(html: string): string {
  return documentPurifier().sanitize(html, {
    USE_PROFILES: { html: true, svg: true, svgFilters: true },
    // DOMPurify leaves `use` out of its SVG profile, because it can draw
    // another file. The hook above lets it draw only the document's own.
    ADD_TAGS: ['mark', 'use'],
    ADD_ATTR: ['target', 'href', ...CORE_ATTRIBUTES],
    FORBID_TAGS: [
      'image',
      'feImage',
      'foreignObject',
      'input',
      'picture',
      'source',
      'button',
      'select',
      'textarea',
      'form',
    ],
  });
}
