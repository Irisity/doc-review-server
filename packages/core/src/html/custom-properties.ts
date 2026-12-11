// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- the web, server and tool projects compile this file but not the declarations beside it, and an ambient module file cannot be imported.
/// <reference path="../css-tree-subpaths.d.ts" />
// The sanitizer runs on the server, so this module uses only css-tree's
// light entry points. See css-tree-subpaths.d.ts.
import { tokenize, tokenTypes } from 'css-tree/tokenizer';
import { ident } from 'css-tree/utils';

/** The prefix of the names a document gives its keyframes, cascade layers, font families and custom properties. */
export const NAME_PREFIX = 'doc-html-';

/**
 * The name that the page gives a document's custom property, so the
 * document's custom properties never meet the page's. `name` is the property
 * as written in CSS, with its leading `--`, and the result is written the
 * same way.
 */
export function renamedCustomProperty(name: string): string {
  const decoded = ident.decode(name);
  return ident.encode(`--${NAME_PREFIX}${decoded.slice(2)}`);
}

/**
 * `css` with the name of every custom property that a `var()` reads
 * renamed, as `renamedCustomProperty` does. With `declarations` set, `css` is
 * a list of declarations, and the names it declares get renamed too.
 */
export function renameCustomProperties(css: string, declarations: boolean): string {
  let out = '';
  let last = 0;
  let afterVar = false;
  // Whether the next identifier would start a declaration of the list.
  let atStart = declarations;
  let declared: { start: number; end: number } | null = null;
  const rename = (start: number, end: number) => {
    const name = css.slice(start, end);
    if (!ident.decode(name).startsWith('--')) return;
    out += css.slice(last, start) + renamedCustomProperty(name);
    last = end;
  };
  tokenize(css, (type, start, end) => {
    const space = type === tokenTypes.WhiteSpace;
    if (space) return;
    if (declared) {
      if (type === tokenTypes.Colon) rename(declared.start, declared.end);
      declared = null;
    }
    if (afterVar && type === tokenTypes.Ident) rename(start, end);
    afterVar = false;
    if (type === tokenTypes.Function) {
      const name = ident.decode(css.slice(start, end - 1)).toLowerCase();
      afterVar = name === 'var';
    } else if (atStart && type === tokenTypes.Ident) {
      declared = { start, end };
    }
    atStart = declarations && type === tokenTypes.Semicolon;
  });
  return out + css.slice(last);
}
