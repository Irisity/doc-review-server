import type { Element, Properties, Root } from 'hast';
import { defaultSchema, type Schema } from 'hast-util-sanitize';
import { visit } from 'unist-util-visit';
import { browserTrimUrl } from '../markdown/rewriteLocalUrls';
import { renameCustomProperties } from './custom-properties';

/** The prefix that the sanitizer writes before every id, as GitHub does. */
export const ID_PREFIX = 'user-content-';

/**
 * Elements of HTML that a document may use beyond markdown's list. The
 * review standard allows every element that shows content and needs no
 * script, so this adds the sectioning, figure and text-level elements that
 * reports use.
 */
const HTML_TAGS = [
  'abbr',
  'address',
  'article',
  'aside',
  'bdi',
  'bdo',
  'caption',
  'cite',
  'col',
  'colgroup',
  'data',
  'dfn',
  'figcaption',
  'figure',
  'footer',
  'header',
  'hgroup',
  'main',
  'mark',
  'meter',
  'nav',
  'progress',
  'small',
  'time',
  'u',
  'wbr',
];

/**
 * Elements of inline SVG that draw. `image` and `feImage` load an image
 * from outside, `foreignObject` holds HTML, and `script`, `animate` and
 * `set` can act, so none of them is here.
 */
const SVG_TAGS = [
  'svg',
  'g',
  'defs',
  'symbol',
  'use',
  'title',
  'desc',
  'metadata',
  'path',
  'line',
  'rect',
  'circle',
  'ellipse',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'textPath',
  'marker',
  'linearGradient',
  'radialGradient',
  'stop',
  'pattern',
  'clipPath',
  'mask',
  'filter',
  'feBlend',
  'feColorMatrix',
  'feComponentTransfer',
  'feComposite',
  'feDropShadow',
  'feFlood',
  'feFuncA',
  'feFuncB',
  'feFuncG',
  'feFuncR',
  'feGaussianBlur',
  'feMerge',
  'feMergeNode',
  'feMorphology',
  'feOffset',
  'feTurbulence',
];

/** The attributes of inline SVG, as hast properties, that change only how a drawing looks. */
const SVG_PROPERTIES = [
  'viewBox',
  'preserveAspectRatio',
  'width',
  'height',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'fx',
  'fy',
  'd',
  'points',
  'pathLength',
  'transform',
  'fill',
  'fillOpacity',
  'fillRule',
  'stroke',
  'strokeWidth',
  'strokeDasharray',
  'strokeDashoffset',
  'strokeLinecap',
  'strokeLinejoin',
  'strokeMiterLimit',
  'strokeOpacity',
  'opacity',
  'color',
  'display',
  'visibility',
  'overflow',
  'vectorEffect',
  'paintOrder',
  'markerStart',
  'markerMid',
  'markerEnd',
  'markerWidth',
  'markerHeight',
  'markerUnits',
  'refX',
  'refY',
  'orient',
  'clipPath',
  'clipPathUnits',
  'clipRule',
  'mask',
  'maskUnits',
  'maskContentUnits',
  'filter',
  'filterUnits',
  'primitiveUnits',
  'patternUnits',
  'patternContentUnits',
  'patternTransform',
  'gradientUnits',
  'gradientTransform',
  'spreadMethod',
  'offset',
  'stopColor',
  'stopOpacity',
  'textAnchor',
  'dominantBaseline',
  'alignmentBaseline',
  'baselineShift',
  'fontFamily',
  'fontSize',
  'fontStyle',
  'fontWeight',
  'letterSpacing',
  'wordSpacing',
  'textDecoration',
  'dx',
  'dy',
  'rotate',
  'textLength',
  'lengthAdjust',
  'startOffset',
  'href',
  'xLinkHref',
  'in',
  'in2',
  'result',
  'stdDeviation',
  'mode',
  'operator',
  'k1',
  'k2',
  'k3',
  'k4',
  'values',
  'type',
  'tableValues',
  'slope',
  'intercept',
  'amplitude',
  'exponent',
  'floodColor',
  'floodOpacity',
  'colorInterpolationFilters',
  'baseFrequency',
  'numOctaves',
  'seed',
  'stitchTiles',
  'radius',
  'role',
  'ariaLabel',
  'ariaHidden',
  'focusable',
  'version',
  'xmlns',
];

/**
 * Elements whose content the sanitizer drops with them. Unknown elements
 * otherwise keep their content, and the text of these must not show.
 */
const STRIPPED_TAGS = [
  'script',
  'style',
  'noscript',
  'template',
  'iframe',
  'object',
  'embed',
  'canvas',
  'video',
  'audio',
  'select',
  'textarea',
  'button',
  'datalist',
  'option',
  'foreignObject',
];

/** Markdown's elements that the review standard refuses in an HTML document. */
const REFUSED_TAGS = new Set(['input', 'picture', 'source']);

/**
 * `attributes` with every rule that limits an element's classes, such as
 * GitHub's `task-list-item` on `li`, replaced by any class. A report styles
 * its own elements, so its classes must all survive.
 */
function anyClassName(attributes: NonNullable<Schema['attributes']>): Schema['attributes'] {
  return Object.fromEntries(
    Object.entries(attributes).map(([tag, rules]) => [
      tag,
      rules.map((rule) => (Array.isArray(rule) && rule[0] === 'className' ? 'className' : rule)),
    ]),
  );
}

/**
 * The allowlist of an HTML document. It starts from GitHub's, as the markdown
 * plugin's does, and adds the elements above. Every element may carry
 * `class`, `style` and its own `data-*` attributes. This schema does not
 * drop the reserved `data-*` attributes, because the local link rewriter
 * writes some of them before sanitizing. `renderHtmlRevision` drops the
 * document's own before that rewriter runs. The steps after sanitizing drop
 * every `url()` that loads from outside and every remote image.
 */
export const htmlSanitizeSchema: Schema = {
  ...defaultSchema,
  tagNames: [
    ...(defaultSchema.tagNames ?? []).filter((tag) => !REFUSED_TAGS.has(tag)),
    ...HTML_TAGS,
    ...SVG_TAGS,
  ],
  strip: STRIPPED_TAGS,
  // A reader's browser must contact no host while it shows a revision, so an
  // image may hold only a `data:` address or a relative path. The page gives
  // a relative path that names an uploaded image the image's address.
  protocols: {
    ...defaultSchema.protocols,
    src: ['data'],
  },
  attributes: {
    ...anyClassName(defaultSchema.attributes ?? {}),
    '*': [
      ...(defaultSchema.attributes?.['*'] ?? []),
      'className',
      'style',
      'data*',
      'role',
      'ariaLabel',
      'ariaLabelledBy',
      'ariaDescribedBy',
      'ariaHidden',
    ],
    a: [...(defaultSchema.attributes?.a ?? []), 'target', 'rel'],
    col: ['span'],
    colgroup: ['span'],
    time: ['dateTime'],
    data: ['value'],
    meter: ['value', 'min', 'max', 'low', 'high', 'optimum'],
    progress: ['value', 'max'],
    ...Object.fromEntries(SVG_TAGS.map((tag) => [tag, SVG_PROPERTIES])),
  },
};

/** A `url()` in CSS, with its argument quoted or not. */
const CSS_URL = /url\(\s*(['"]?)(.*?)\1\s*\)/gi;

/**
 * `css` with every `url()` that is neither a `data:` address nor a reference
 * to an element of the document replaced by `none`, so it loads nothing from
 * outside. Each reference to an id the document holds names its prefixed id.
 *
 * `css` must hold no CSS escape, no comment and no `image()` or `image-set()`
 * function, because this function reads only the literal text `url(`. A
 * caller must drop such a value first, as `finishSanitizing` does.
 */
export function rewriteCssUrls(css: string, ids: ReadonlySet<string>): string {
  return css.replace(CSS_URL, (whole, quote: string, target: string) => {
    if (/^data:/i.test(target.trim())) return whole;
    if (target.startsWith('#')) return `url(${quote}${prefixedReference(target, ids)}${quote})`;
    return 'none';
  });
}

/** The properties that hold CSS, which can load from outside through a `url()`. */
const CSS_PROPERTIES = [
  'style',
  'fill',
  'stroke',
  'markerStart',
  'markerMid',
  'markerEnd',
  'clipPath',
  'mask',
  'filter',
];

/** CSS that this sanitizer cannot read safely: an escape, a comment, or a function that loads an image. */
const UNREADABLE_CSS = /\\|\/\*|image(?:-set)?\(/i;

/** The declarations of `style` that stop a reader from selecting text or clicking a highlight. */
const BLOCKING_DECLARATIONS =
  /(^|;)\s*(?:-(?:webkit|moz|ms)-)?(?:user-select|pointer-events)\s*:[^;]*/gi;

/**
 * `css` made safe for a reader's browser, or null when the property holding
 * it must go. `css` is a `style` attribute when `isStyle` is set.
 */
function safeCss(css: string, ids: ReadonlySet<string>, isStyle: boolean): string | null {
  if (UNREADABLE_CSS.test(css)) return null;
  let safe = rewriteCssUrls(css, ids);
  // A `url(` that no match of CSS_URL covers is unterminated, so it can still load.
  if (/url\(/i.test(safe.replace(CSS_URL, ''))) return null;
  if (isStyle) {
    safe = safe.replace(BLOCKING_DECLARATIONS, '$1');
    if (/^[\s;]*$/.test(safe)) return null;
  }
  return renameCustomProperties(safe, isStyle);
}

/** `#name` with the prefix the sanitizer gave the id, when the document holds it. */
function prefixedReference(reference: string, ids: ReadonlySet<string>): string {
  const name = reference.slice(1);
  return ids.has(ID_PREFIX + name) ? `#${ID_PREFIX}${name}` : reference;
}

/**
 * Finish what the schema cannot express, after sanitizing:
 *
 * - Drop the `href` of a `use` element that names anything but an id in the
 *   document.
 * - Point every reference to an id at the prefixed id, in links, in SVG
 *   attributes such as `marker-end`, and in `style` attributes.
 * - Treat `style` and the SVG attributes that take a `url()` as CSS. Drop
 *   one that holds a CSS escape, a comment, `image()` or `image-set()`, or
 *   a `url(` that never closes. Replace every `url()` that loads from
 *   outside by `none`.
 * - Drop the declarations of `user-select` and `pointer-events` from `style`.
 * - Rename every custom property that `style` declares and every one that a
 *   `var()` reads, as `scopeCss` does for the document's stylesheets.
 * - Drop the `src` of an `img` that starts with `//`, which the schema reads
 *   as a relative path and a browser reads as a host.
 *
 * Reserved `data-*` attributes are not dropped here. `renderHtmlRevision`
 * drops the document's own before its link rewriter writes core's.
 *
 * `tree` must be sanitized with `htmlSanitizeSchema`, which prefixes ids.
 */
export function finishSanitizing(tree: Root): void {
  const ids = new Set<string>();
  visit(tree, 'element', (node: Element) => {
    const id = node.properties?.id;
    if (typeof id === 'string') ids.add(id);
  });
  visit(tree, 'element', (node: Element) => {
    const properties: Properties = node.properties ?? {};
    for (const key of ['href', 'xLinkHref']) {
      const value = properties[key];
      if (typeof value !== 'string') continue;
      if (value.startsWith('#')) {
        properties[key] = prefixedReference(value, ids);
      } else if (node.tagName === 'use') {
        delete properties[key];
      }
    }
    for (const key of CSS_PROPERTIES) {
      const value = properties[key];
      if (typeof value !== 'string') continue;
      const safe = safeCss(value, ids, key === 'style');
      if (safe === null) delete properties[key];
      else properties[key] = safe;
    }
    const src = properties.src;
    if (
      node.tagName === 'img' &&
      typeof src === 'string' &&
      /^[\\/]{2}/.test(browserTrimUrl(src))
    ) {
      delete properties.src;
    }
    node.properties = properties;
  });
}
