import * as csstree from 'css-tree';
import type { CssNode, Declaration, FeatureRange, Atrule, Rule, SelectorList } from 'css-tree';
import { BODY_CLASS, ROOT_CLASS } from './render';
import { NAME_PREFIX, renameCustomProperties, renamedCustomProperty } from './custom-properties';
import { ID_PREFIX } from './sanitize';

/** The class of the page's element that holds an HTML document. */
export const DOCUMENT_CLASS = 'html-document';

/** The container name of that element, which the rewritten width queries test. */
export const CONTAINER_NAME = 'doc-html';

export interface ScopeCssOptions {
  /** The page's theme, which `prefers-color-scheme` and `color-scheme` follow. */
  theme: 'light' | 'dark';
}

/** Properties that would stop a reviewer from selecting text or clicking a highlight. */
const DROPPED_PROPERTIES = new Set(['user-select', 'pointer-events']);

/** Functions whose arguments name an image or a file to load. */
const LOADING_FUNCTIONS = new Set([
  'src',
  'image',
  'image-set',
  'cross-fade',
  'element',
  '-webkit-image-set',
  '-webkit-cross-fade',
  '-moz-element',
]);

/** The width features of a media query, which become container conditions. */
const WIDTH_FEATURES = new Set(['width', 'min-width', 'max-width']);

/** The media types a review page matches, since it shows on a screen. */
const SCREEN_TYPES = new Set(['all', 'screen']);

/**
 * At-rules whose block holds rules or declarations the rewrite keeps. The
 * rewrite drops every other at-rule, such as `@import`, which loads CSS from
 * outside, `@property`, whose names would reach the page, and `@scope`,
 * whose roots could match the page.
 */
const KEPT_AT_RULES = new Set(['media', 'supports', 'container', 'layer', 'font-face']);

/** Whether `name`, without a vendor prefix, names keyframes. */
function isKeyframes(name: string): boolean {
  return /^(-[a-z]+-)?keyframes$/.test(name);
}

/**
 * Rewrite an HTML document's CSS so that it applies only inside the page's
 * element that holds the document, as the design's section on the styles of
 * an HTML document describes.
 *
 * - Every selector matches only inside the element of class
 *   `DOCUMENT_CLASS`. `html` and `:root` match the element in place of
 *   `html`, and `body` the element in place of `body`, with their
 *   specificity kept.
 * - Id selectors and `url(#…)` references name the ids that the sanitizer
 *   prefixed.
 * - A width condition of a media query becomes the same condition of a
 *   container query on that element, also inside `or`, `not` or nested
 *   parentheses. `prefers-color-scheme` tests the page's theme, and a
 *   print-only query never matches.
 * - A `color-scheme` that allows both light and dark takes the theme.
 * - Declarations of `user-select` and `pointer-events` go, and so does every
 *   declaration that would load anything from outside the document. Only a
 *   `data:` address or a reference to an id stays.
 * - Keyframes, cascade layers, the font families of `@font-face` rules and
 *   custom properties get names of their own, so they never change the
 *   page's. A custom property gets its name where the document declares it
 *   and where a `var()` reads it.
 * - A nested selector that uses `&` must also have an ancestor of class
 *   `DOCUMENT_CLASS`, so it can't match the page outside the element.
 * - A rule that stands for a media query list nested many levels deep stops
 *   growing once its copies pass a budget, and the rewrite then drops it.
 *   The rewrite also drops a rule whose media query mixes width conditions
 *   with others in more than `MAX_PAGE_QUERIES` combinations.
 */
export function scopeCss(css: string, options: ScopeCssOptions): string {
  const sheet = csstree.parse(css, { parseCustomProperty: true });
  if (sheet.type !== 'StyleSheet') return '';
  const keyframes = new Set<string>();
  const fontFamilies = new Set<string>();
  csstree.walk(sheet, {
    visit: 'Atrule',
    enter(node) {
      const name = node.name.toLowerCase();
      if (isKeyframes(name) && node.prelude) {
        keyframes.add(keyframesName(csstree.generate(node.prelude)));
      } else if (name === 'font-face' && node.block) {
        for (const declaration of node.block.children) {
          if (declaration.type !== 'Declaration') continue;
          if (csstree.ident.decode(declaration.property).toLowerCase() !== 'font-family') continue;
          if (declaration.value.type !== 'Value') continue;
          const family = familyAt(declaration.value.children.toArray());
          if (family) fontFamilies.add(family.name);
        }
      }
    },
  });
  // Each copy of a rule that a mixed media query list makes costs the rule's
  // nodes. This budget stops nested mixed lists from multiplying the CSS.
  const scope = new Scope(options, keyframes, fontFamilies, 4 * countNodes([sheet]));
  sheet.children = listOf(
    scope.nodes(sheet.children.toArray(), { nested: false, keyframes: false, layer: false }),
  );
  return csstree.generate(sheet);
}

interface Place {
  /** Whether the node sits inside a style rule, where selectors are relative. */
  nested: boolean;
  /** Whether the node sits inside `@keyframes`, where selectors are offsets. */
  keyframes: boolean;
  /**
   * Whether the node sits inside an `@layer` block, whose layer names are
   * relative to that layer and so never meet the page's.
   */
  layer: boolean;
}

/**
 * A media query rewritten for the page. It matches when all its media
 * conditions and all its container conditions do. Each condition is one
 * condition in parentheses, so that `and` can join it to others.
 */
interface PageQuery {
  media: string[];
  container: string[];
}

/** The page query that always matches. */
const ALWAYS: PageQuery = { media: [], container: [] };

/**
 * The most page queries that one media query may make. A query that mixes
 * width conditions with others through `or` makes one page query for each
 * combination, so nested lists of them could otherwise multiply.
 */
const MAX_PAGE_QUERIES = 32;

/**
 * A media condition as the page tests it. True and false stand for
 * conditions that the page's theme decides.
 */
type Condition =
  | boolean
  | { kind: 'media' | 'container'; text: string }
  | { kind: 'not'; operand: Condition }
  | { kind: 'and' | 'or'; operands: Condition[] };

class Scope {
  private readonly options: ScopeCssOptions;
  private readonly keyframes: ReadonlySet<string>;
  private readonly fontFamilies: ReadonlySet<string>;
  /** The number of nodes that the rules a mixed media query list copies may still add. */
  private cloneBudget: number;

  constructor(
    options: ScopeCssOptions,
    keyframes: ReadonlySet<string>,
    fontFamilies: ReadonlySet<string>,
    cloneBudget: number,
  ) {
    this.options = options;
    this.keyframes = keyframes;
    this.fontFamilies = fontFamilies;
    this.cloneBudget = cloneBudget;
  }

  /** The nodes that replace `nodes` in a stylesheet or a block. */
  nodes(nodes: CssNode[], place: Place): CssNode[] {
    return nodes.flatMap((node) => this.node(node, place));
  }

  private node(node: CssNode, place: Place): CssNode[] {
    switch (node.type) {
      case 'Rule':
        return this.rule(node, place);
      case 'Atrule':
        return this.atRule(node, place);
      case 'Declaration':
        return this.misreadRule(node, place) ?? (this.declaration(node) ? [node] : []);
      default:
        return [];
    }
  }

  /**
   * The nodes that replace `declaration` when the browser reads a nested rule
   * in its place, or null when it reads a declaration. css-tree reads a
   * nested rule such as `div:has(&) { … }` as a declaration of the property
   * `div`, whose value holds the rest as raw text. This keeps such a rule
   * when it parses as one, and drops it otherwise.
   */
  private misreadRule(declaration: Declaration, place: Place): CssNode[] | null {
    if (!place.nested || place.keyframes) return null;
    if (csstree.ident.decode(declaration.property).startsWith('--')) return null;
    const text = csstree.generate(declaration);
    let curly = false;
    csstree.tokenize(text, (type) => {
      curly ||= type === csstree.tokenTypes.LeftCurlyBracket;
    });
    if (!curly) return null;
    try {
      const parsed = csstree.parse(text, { context: 'rule', parseCustomProperty: true });
      return parsed.type === 'Rule' ? this.rule(parsed, place) : [];
    } catch {
      return [];
    }
  }

  private rule(rule: Rule, place: Place): CssNode[] {
    if (!place.keyframes) {
      if (rule.prelude.type !== 'SelectorList') return [];
      // A browser drops a top-level rule with a selector that starts with a
      // combinator, such as `~ section`, because only a nested selector can be
      // relative. The rewrite drops it too, so the prefix never turns it into
      // a sibling selector that matches the page beside the document element.
      if (!place.nested && rule.prelude.children.some(startsWithCombinator)) return [];
      this.selectors(rule.prelude, place.nested);
    }
    rule.block.children = listOf(
      this.nodes(rule.block.children.toArray(), { ...place, nested: !place.keyframes }),
    );
    return [rule];
  }

  private atRule(atRule: Atrule, place: Place): CssNode[] {
    const name = atRule.name.toLowerCase();
    if (isKeyframes(name)) {
      if (!atRule.prelude || !atRule.block) return [];
      const keyframes = keyframesName(csstree.generate(atRule.prelude));
      atRule.prelude = raw(csstree.ident.encode(NAME_PREFIX + keyframes));
      atRule.block.children = listOf(
        this.nodes(atRule.block.children.toArray(), {
          nested: false,
          keyframes: true,
          layer: false,
        }),
      );
      return [atRule];
    }
    if (!KEPT_AT_RULES.has(name)) return [];
    if (name === 'layer' && atRule.prelude && !place.layer) {
      const names = csstree
        .generate(atRule.prelude)
        .split(',')
        .map((layer) => layer.trim())
        .filter((layer) => layer !== '');
      atRule.prelude = raw(names.map((layer) => NAME_PREFIX + layer).join(', '));
    }
    if (!atRule.block) return name === 'layer' ? [atRule] : [];
    const inner = name === 'layer' ? { ...place, layer: true } : place;
    const children = this.nodes(atRule.block.children.toArray(), inner);
    if (name === 'media') return this.media(atRule, children);
    atRule.block.children = listOf(children);
    return [atRule];
  }

  /** The nodes that replace an `@media` rule whose block now holds `children`. */
  private media(atRule: Atrule, children: CssNode[]): CssNode[] {
    const prelude = atRule.prelude;
    const list = prelude?.type === 'AtrulePrelude' ? prelude.children.first : null;
    if (!list || list.type !== 'MediaQueryList') return [];
    const queries = list.children.toArray().map((query: CssNode) => this.mediaQuery(query));
    if (queries.some((query) => query === null)) return [];
    const matching = queries.flatMap((query) => query ?? []);
    if (matching.length === 0) return [];
    if (matching.some((query) => query.media.length === 0 && query.container.length === 0)) {
      return children;
    }
    if (matching.every((query) => query.container.length === 0)) {
      return [
        wrap('media', matching.map((query) => query.media.join(' and ')).join(', '), children),
      ];
    }
    if (matching.every((query) => query.media.length === 0)) {
      const conditions = matching.map((query) => query.container);
      return [wrap('container', containerPrelude(conditions), children)];
    }
    // A media condition can't join a container condition in one query, so
    // each query wraps its own copy of the rules. The budget stops nested
    // mixed lists from multiplying the CSS.
    if (children.length === 0) return [];
    const cost = countNodes(children) * matching.length;
    if (cost > this.cloneBudget) return [];
    this.cloneBudget -= cost;
    return matching.map((query) => {
      const inner =
        query.container.length > 0
          ? [wrap('container', containerPrelude([query.container]), cloneAll(children))]
          : cloneAll(children);
      return query.media.length > 0 ? wrap('media', query.media.join(' and '), inner) : inner[0];
    });
  }

  /**
   * A media query as the page tests it: the queries that match when any of
   * them matches. The result is empty when the query can't match on the page,
   * and null when its conditions make more than `MAX_PAGE_QUERIES` queries.
   */
  private mediaQuery(query: CssNode): PageQuery[] | null {
    if (query.type !== 'MediaQuery') return [{ media: [csstree.generate(query)], container: [] }];
    const type = query.mediaType?.toLowerCase() ?? null;
    const screen = type === null || SCREEN_TYPES.has(type);
    let condition: Condition = query.condition ? this.condition(query.condition) : true;
    if (query.modifier === 'not') {
      // `not print and (…)` matches on a screen, whatever its condition is.
      if (!screen) return [ALWAYS];
      condition = negate(condition);
    } else if (!screen) {
      return [];
    }
    return pageQueries(condition);
  }

  /**
   * A media condition as a tree of the page's conditions. A width condition
   * becomes a container condition, and `prefers-color-scheme` becomes true or
   * false by the page's theme. A condition that mixes `and` with `or`, or
   * that the parser read some other way the grammar does not allow, stays as
   * one media condition, which the browser judges.
   */
  private condition(node: CssNode): Condition {
    switch (node.type) {
      case 'Feature': {
        const feature = node.name.toLowerCase();
        if (feature === 'prefers-color-scheme') {
          const value = node.value ? csstree.generate(node.value).toLowerCase() : null;
          return value === null || value === this.options.theme;
        }
        const kind = WIDTH_FEATURES.has(feature) ? 'container' : 'media';
        return { kind, text: csstree.generate(node) };
      }
      case 'FeatureRange':
        return { kind: testsWidth(node) ? 'container' : 'media', text: csstree.generate(node) };
      case 'Condition':
        break;
      default:
        return { kind: 'media', text: `(${csstree.generate(node)})` };
    }
    const parts = node.children.toArray();
    const operator = (part: CssNode | undefined) =>
      part?.type === 'Identifier' ? part.name.toLowerCase() : null;
    const opaque: Condition = { kind: 'media', text: `(${csstree.generate(node)})` };
    if (operator(parts[0]) === 'not') {
      if (parts.length !== 2 || operator(parts[1]) !== null) return opaque;
      return negate(this.condition(parts[1]));
    }
    const join = operator(parts[1]);
    if (parts.length > 1 && join !== 'and' && join !== 'or') return opaque;
    const operands: Condition[] = [];
    for (let index = 0; index < parts.length; index += 1) {
      const isOperand = index % 2 === 0;
      if (isOperand !== (operator(parts[index]) === null)) return opaque;
      if (!isOperand && operator(parts[index]) !== join) return opaque;
      if (index === parts.length - 1 && !isOperand) return opaque;
      if (isOperand) operands.push(this.condition(parts[index]));
    }
    return join === 'or' ? anyOf(operands) : allOf(operands);
  }

  /** Rewrite a rule's selectors in place, as `scopeCss` describes. */
  private selectors(list: SelectorList, nested: boolean): void {
    csstree.walk(list, (node) => {
      if (node.type === 'IdSelector') {
        node.name = ID_PREFIX + node.name;
      } else if (node.type === 'TypeSelector') {
        const tag = node.name.toLowerCase();
        if (tag === 'html' || tag === 'body' || tag === 'div') {
          // The elements in place of `html` and `body` are `div` elements, so a
          // `div` selector must not match them. The `:where()` keeps the
          // specificity of the author's selector.
          const replaced = node as unknown as { type: string; value: string };
          replaced.type = 'Raw';
          replaced.value =
            tag === 'div'
              ? `div:not(:where(.${ROOT_CLASS}, .${BODY_CLASS}))`
              : `div:where(.${tag === 'html' ? ROOT_CLASS : BODY_CLASS})`;
        }
      } else if (node.type === 'PseudoClassSelector' && node.name.toLowerCase() === 'root') {
        const replaced = node as unknown as { type: string; name: string };
        replaced.type = 'ClassSelector';
        replaced.name = ROOT_CLASS;
      }
    });
    for (const selector of list.children) {
      if (selector.type !== 'Selector') continue;
      if (nested) {
        // The browser makes a nested selector without `&` relative to its
        // parent, which sits inside the element, and so it does one that
        // starts with a combinator. A selector with `&` elsewhere, such as
        // `:has(&)`, can match above the parent, so it gets an ancestor in
        // the element. The `:where()` keeps the author's specificity.
        if (selector.children.first?.type === 'Combinator' || !usesNesting(selector)) continue;
        selector.children.prependData({ type: 'Combinator', name: ' ' });
        selector.children.prependData(
          raw(`:where(.${DOCUMENT_CLASS})`) as unknown as csstree.ClassSelector,
        );
        continue;
      }
      selector.children.prependData({ type: 'Combinator', name: ' ' });
      selector.children.prependData({ type: 'ClassSelector', name: DOCUMENT_CLASS });
    }
  }

  /**
   * Give each family of the declaration's list that an `@font-face` rule of the
   * document declares the name of its own. Other families, such as generic
   * names and Google Fonts families, keep theirs.
   */
  private renameFamilies(declaration: Declaration): void {
    if (declaration.value.type !== 'Value') return;
    const nodes = declaration.value.children.toArray();
    const renamed: CssNode[] = [];
    let start = 0;
    for (let end = 0; end <= nodes.length; end += 1) {
      if (end < nodes.length && !isComma(nodes[end])) continue;
      const group = nodes.slice(start, end);
      const family = familyAt(group);
      if (family && this.fontFamilies.has(family.name)) {
        renamed.push(...group.slice(0, family.from), {
          type: 'String',
          value: NAME_PREFIX + family.name,
        } as CssNode);
      } else {
        renamed.push(...group);
      }
      if (end < nodes.length) renamed.push(nodes[end]);
      start = end + 1;
    }
    declaration.value.children = listOf(renamed);
  }

  /** Whether to keep `declaration`, which this rewrites in place. */
  private declaration(declaration: Declaration): boolean {
    if (csstree.ident.decode(declaration.property).startsWith('--')) {
      declaration.property = renamedCustomProperty(declaration.property);
    }
    const property = csstree.ident.decode(declaration.property).toLowerCase();
    if (DROPPED_PROPERTIES.has(property.replace(/^-[a-z]+-/, ''))) return false;
    const animation = /^(-[a-z]+-)?animation(-name)?$/.test(property);
    csstree.walk(declaration.value, (node) => {
      if (node.type === 'Url' && node.value.startsWith('#')) {
        node.value = `#${ID_PREFIX}${node.value.slice(1)}`;
      } else if (node.type === 'Identifier' && animation && this.keyframes.has(decoded(node))) {
        node.name = csstree.ident.encode(NAME_PREFIX + decoded(node));
      } else if (node.type === 'String' && animation && this.keyframes.has(node.value)) {
        node.value = NAME_PREFIX + node.value;
      }
    });
    if (/^(-[a-z]+-)?font(-family)?$/.test(property)) this.renameFamilies(declaration);
    const value = csstree.generate(declaration.value);
    if (loadsFromOutside(value)) return false;
    const renamed = renameCustomProperties(value, false);
    if (renamed !== value) declaration.value = raw(renamed);
    if (property === 'color-scheme') {
      const words = identifiers(value);
      if (words.includes('light') && words.includes('dark')) {
        declaration.value = raw(this.options.theme);
      }
    }
    return true;
  }
}

/** The decoded name of an identifier. */
function decoded(node: csstree.Identifier): string {
  return csstree.ident.decode(node.name);
}

/** Whether the node at `index` directly follows a `/`, as the line height of a font shorthand does. */
function followsSlash(group: CssNode[], index: number): boolean {
  const before = group[index - 1];
  return before?.type === 'Operator' && before.value === '/';
}

/** Whether `selector` is a selector that starts with a combinator. */
function startsWithCombinator(selector: CssNode): boolean {
  return selector.type === 'Selector' && selector.children.first?.type === 'Combinator';
}

/** Whether `node` is a comma between the items of a value. */
function isComma(node: CssNode): boolean {
  return node.type === 'Operator' && node.value === ',';
}

/**
 * The font family that ends `group`, the nodes of one comma-separated item,
 * and where its nodes start in `group`. A family is a string, or the
 * identifiers that follow the last other node. A family starts after a `/`
 * and its line height, as in `font: 14px/normal Brand`. Its name is lower-cased,
 * with one space between identifiers. The result is null when `group` ends
 * in neither.
 */
function familyAt(group: CssNode[]): { name: string; from: number } | null {
  const last = group[group.length - 1];
  if (!last) return null;
  if (last.type === 'String') return { name: last.value.toLowerCase(), from: group.length - 1 };
  let from = group.length;
  while (from > 0 && group[from - 1].type === 'Identifier' && !followsSlash(group, from - 1)) {
    from -= 1;
  }
  if (from === group.length) return null;
  const words = group.slice(from).map((node) => decoded(node as csstree.Identifier));
  return { name: words.join(' ').toLowerCase(), from };
}

/** Whether `selector` holds the nesting selector `&`, which no string or attribute value hides. */
function usesNesting(selector: CssNode): boolean {
  const text = csstree.generate(selector);
  let found = false;
  csstree.tokenize(text, (type, start, end) => {
    found ||= type === csstree.tokenTypes.Delim && text.slice(start, end) === '&';
  });
  return found;
}

/** The number of nodes in `nodes` and everything under them. */
function countNodes(nodes: CssNode[]): number {
  let count = 0;
  for (const node of nodes) {
    csstree.walk(node, () => {
      count += 1;
    });
  }
  return count;
}

/** Whether CSS `value` names anything to load other than a `data:` address or an id. */
function loadsFromOutside(value: string): boolean {
  let outside = false;
  let urlFunction = false;
  csstree.tokenize(value, (type, start, end) => {
    const text = value.slice(start, end);
    if (type === csstree.tokenTypes.BadUrl) {
      outside = true;
    } else if (type === csstree.tokenTypes.Url) {
      outside ||= !isInside(csstree.url.decode(text));
    } else if (urlFunction && type !== csstree.tokenTypes.WhiteSpace) {
      // The browser reads an escaped name such as `u\72l(` as `url(`, with
      // an unquoted address the tokenizer doesn't take as one. Only a quoted
      // address inside the document passes.
      outside ||= type !== csstree.tokenTypes.String || !isInside(csstree.string.decode(text));
      urlFunction = false;
    } else if (type === csstree.tokenTypes.Function) {
      const name = csstree.ident.decode(text.slice(0, -1)).toLowerCase();
      if (LOADING_FUNCTIONS.has(name)) outside = true;
      urlFunction = name === 'url';
    }
  });
  return outside;
}

/** Whether `address` stays inside the document: a `data:` address or a reference to an id. */
function isInside(address: string): boolean {
  const trimmed = address.trim();
  return trimmed.startsWith('#') || /^data:/i.test(trimmed);
}

/** The identifiers of CSS `value`, decoded and lower-cased. */
function identifiers(value: string): string[] {
  const words: string[] = [];
  csstree.tokenize(value, (type, start, end) => {
    if (type === csstree.tokenTypes.Ident) {
      words.push(csstree.ident.decode(value.slice(start, end)).toLowerCase());
    }
  });
  return words;
}

/** The name that `@keyframes` gives, written as an identifier or a string. */
function keyframesName(prelude: string): string {
  const trimmed = prelude.trim();
  return /^["']/.test(trimmed) ? csstree.string.decode(trimmed) : csstree.ident.decode(trimmed);
}

/** Whether a range feature, such as `(width >= 900px)`, tests the width. */
function testsWidth(feature: FeatureRange): boolean {
  return [feature.left, feature.middle, feature.right].some(
    (part) => part?.type === 'Identifier' && part.name.toLowerCase() === 'width',
  );
}

/** The condition that matches when `condition` does not. */
function negate(condition: Condition): Condition {
  if (typeof condition === 'boolean') return !condition;
  if (condition.kind === 'not') return condition.operand;
  return { kind: 'not', operand: condition };
}

/** The condition that matches when all of `operands` match. */
function allOf(operands: Condition[]): Condition {
  if (operands.includes(false)) return false;
  const left = operands.filter((operand) => operand !== true);
  if (left.length <= 1) return left[0] ?? true;
  return { kind: 'and', operands: left };
}

/** The condition that matches when any of `operands` matches. */
function anyOf(operands: Condition[]): Condition {
  if (operands.includes(true)) return true;
  const left = operands.filter((operand) => operand !== false);
  if (left.length <= 1) return left[0] ?? false;
  return { kind: 'or', operands: left };
}

/**
 * Whether `condition` tests only media features, only container features, or
 * both. The result is `mixed` for true and false too, which test neither.
 */
function kindOf(condition: Condition): 'media' | 'container' | 'mixed' {
  if (typeof condition === 'boolean') return 'mixed';
  if ('text' in condition) return condition.kind;
  if (condition.kind === 'not') return kindOf(condition.operand);
  const kinds = new Set(condition.operands.map(kindOf));
  const [only] = kinds;
  return kinds.size === 1 ? only : 'mixed';
}

/**
 * The text of `condition` as one condition in parentheses.
 * `condition` must be neither true nor false.
 */
function conditionText(condition: Condition): string {
  if (typeof condition === 'boolean') throw new Error('A constant condition has no text.');
  if ('text' in condition) return condition.text;
  if (condition.kind === 'not') return `(not ${conditionText(condition.operand)})`;
  return `(${condition.operands.map(conditionText).join(` ${condition.kind} `)})`;
}

/**
 * The page queries that match when `condition` does, as `mediaQuery`
 * describes. A media condition can't join a container condition with `or`
 * or `not`, so a condition that mixes them splits into several queries.
 */
function pageQueries(condition: Condition): PageQuery[] | null {
  if (typeof condition === 'boolean') return condition ? [ALWAYS] : [];
  const kind = kindOf(condition);
  if (condition.kind !== 'and' && kind !== 'mixed') {
    const text = conditionText(condition);
    return [kind === 'media' ? { media: [text], container: [] } : { media: [], container: [text] }];
  }
  if ('text' in condition) return null; // An atom is never mixed, so this never happens.
  if (condition.kind === 'not') {
    // Only `and` and `or` can mix the two kinds, and De Morgan's laws move
    // the `not` onto their operands. `negate` never nests one `not` in another.
    const operand = condition.operand;
    if (typeof operand === 'boolean' || !('operands' in operand)) return null;
    const negated = operand.operands.map(negate);
    return pageQueries(operand.kind === 'and' ? anyOf(negated) : allOf(negated));
  }
  let queries: PageQuery[] = condition.kind === 'and' ? [ALWAYS] : [];
  for (const operand of condition.operands) {
    const these = pageQueries(operand);
    if (these === null) return null;
    queries =
      condition.kind === 'or'
        ? [...queries, ...these]
        : queries.flatMap((query) =>
            these.map((other) => ({
              media: [...query.media, ...other.media],
              container: [...query.container, ...other.container],
            })),
          );
    if (queries.length > MAX_PAGE_QUERIES) return null;
  }
  return queries;
}

/**
 * The prelude of a container query on the page's element that holds the
 * document. It matches when any of `queries` matches, and each query when all
 * its conditions do.
 */
function containerPrelude(queries: string[][]): string {
  const query = (conditions: string[]) => conditions.join(' and ');
  if (queries.length === 1) return `${CONTAINER_NAME} ${query(queries[0])}`;
  const inParens = (conditions: string[]) =>
    conditions.length === 1 ? conditions[0] : `(${query(conditions)})`;
  return `${CONTAINER_NAME} ${queries.map(inParens).join(' or ')}`;
}

/** An at-rule named `name` with `prelude`, whose block holds `children`. */
function wrap(name: string, prelude: string, children: CssNode[]): Atrule {
  return {
    type: 'Atrule',
    name,
    prelude: raw(prelude),
    block: { type: 'Block', children: listOf(children) },
  };
}

function raw(value: string): csstree.Raw {
  return { type: 'Raw', value };
}

function cloneAll(nodes: CssNode[]): CssNode[] {
  return nodes.map((node) => csstree.clone(node));
}

function listOf(nodes: CssNode[]): csstree.List<CssNode> {
  return new csstree.List<CssNode>().fromArray(nodes);
}
