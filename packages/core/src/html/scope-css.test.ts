import { describe, expect, it } from 'vitest';
import { DOCUMENT_CLASS, scopeCss } from './scope-css';

const light = (css: string) => scopeCss(css, { theme: 'light' });
const dark = (css: string) => scopeCss(css, { theme: 'dark' });

describe('scopeCss', () => {
  it('makes every selector match only inside the document element', () => {
    expect(light('p, .card > h2 { color: red }')).toBe(
      '.html-document p,.html-document .card>h2{color:red}',
    );
  });

  it('maps html, :root and body to the elements in their place, keeping their specificity', () => {
    expect(light('html { color: red }')).toBe(
      '.html-document div:where(.doc-html-root){color:red}',
    );
    expect(light(':root { --x: 1 }')).toBe('.html-document .doc-html-root{--doc-html-x:1}');
    expect(light('body > main { margin: 0 }')).toBe(
      '.html-document div:where(.doc-html-body)>main{margin:0}',
    );
    expect(light(':is(:root, html) p { margin: 0 }')).toBe(
      '.html-document :is(.doc-html-root,div:where(.doc-html-root)) p{margin:0}',
    );
  });

  it('points id selectors and references to ids at the ids the sanitizer prefixed', () => {
    expect(light('#flow line { marker-end: url(#arrow) }')).toBe(
      '.html-document #user-content-flow line{marker-end:url(#user-content-arrow)}',
    );
  });

  it('turns width conditions of a media query into container conditions', () => {
    expect(light('@media (max-width: 600px) { p { color: red } }')).toBe(
      '@container doc-html (max-width:600px){.html-document p{color:red}}',
    );
    expect(light('@media (width >= 900px), (max-width: 300px) { p { color: red } }')).toBe(
      '@container doc-html (width>=900px) or (max-width:300px){.html-document p{color:red}}',
    );
  });

  it('keeps other conditions as media conditions beside the container conditions', () => {
    expect(light('@media screen and (min-width: 600px) and (hover: hover) { p { a: b } }')).toBe(
      '@media (hover:hover){@container doc-html (min-width:600px){.html-document p{a:b}}}',
    );
  });

  it('copies the rules for each query when a list mixes width and other conditions', () => {
    expect(light('@media (min-width: 600px), (hover: hover) { p { a: b } }')).toBe(
      '@container doc-html (min-width:600px){.html-document p{a:b}}' +
        '@media (hover:hover){.html-document p{a:b}}',
    );
  });

  it('turns width conditions inside or, not and nested parentheses into container conditions', () => {
    const rewritten: [string, string][] = [
      ['not (min-width: 600px)', '(not (min-width:600px))'],
      ['not screen and (min-width: 600px)', '(not (min-width:600px))'],
      ['((min-width: 600px) and (max-width: 900px))', '(min-width:600px) and (max-width:900px)'],
      ['(max-width: 300px) or (width > 900px)', '((max-width:300px) or (width>900px))'],
    ];
    for (const [query, condition] of rewritten) {
      expect(light(`@media ${query} { p { a: b } }`), query).toBe(
        `@container doc-html ${condition}{.html-document p{a:b}}`,
      );
    }
  });

  it('copies the rules for each side when or joins a width condition and another', () => {
    expect(light('@media (min-width: 600px) or (hover: hover) { p { a: b } }')).toBe(
      '@container doc-html (min-width:600px){.html-document p{a:b}}' +
        '@media (hover:hover){.html-document p{a:b}}',
    );
  });

  it('moves a not onto each condition when it negates width and other conditions together', () => {
    expect(light('@media not ((min-width: 600px) and (hover: hover)) { p { a: b } }')).toBe(
      '@container doc-html (not (min-width:600px)){.html-document p{a:b}}' +
        '@media (not (hover:hover)){.html-document p{a:b}}',
    );
  });

  it('tests prefers-color-scheme inside or and not against the page theme', () => {
    const either = '@media (prefers-color-scheme: dark) or (max-width: 600px) { p { a: b } }';
    expect(dark(either)).toBe('.html-document p{a:b}');
    expect(light(either)).toBe('@container doc-html (max-width:600px){.html-document p{a:b}}');
    const notDark = '@media not (prefers-color-scheme: dark) { p { a: b } }';
    expect(light(notDark)).toBe('.html-document p{a:b}');
    expect(dark(notDark)).toBe('');
  });

  it('keeps or, not and nested parentheses of other conditions as a media query', () => {
    expect(light('@media (hover: hover) or (not (pointer: coarse)) { p { a: b } }')).toBe(
      '@media ((hover:hover) or (not (pointer:coarse))){.html-document p{a:b}}',
    );
  });

  it('leaves a condition that mixes and with or to the browser, which rejects it', () => {
    expect(light('@media (min-width: 600px) and (hover: hover) or (color) { p { a: b } }')).toBe(
      '@media ((min-width:600px) and (hover:hover) or (color)){.html-document p{a:b}}',
    );
  });

  it('drops a rule whose query mixes width and other conditions in too many combinations', () => {
    const mixed = '((min-width: 1px) or (hover: hover))';
    expect(light(`@media ${mixed} { p { a: b } }`)).not.toBe('');
    expect(light(`@media ${Array(6).fill(mixed).join(' and ')} { p { a: b } }`)).toBe('');
  });

  it('drops print rules and keeps screen rules without their query', () => {
    expect(light('@media print { p { display: none } }')).toBe('');
    expect(light('@media screen, print { p { a: b } }')).toBe('.html-document p{a:b}');
    expect(light('@media not print { p { a: b } }')).toBe('.html-document p{a:b}');
  });

  it('tests prefers-color-scheme against the page theme', () => {
    const css =
      '@media (prefers-color-scheme: dark) { p { color: white } }' +
      '@media (prefers-color-scheme: light) { p { color: black } }';
    expect(dark(css)).toBe('.html-document p{color:white}');
    expect(light(css)).toBe('.html-document p{color:black}');
  });

  it('gives a color-scheme that allows both light and dark the page theme', () => {
    expect(dark(':root { color-scheme: light dark }')).toBe(
      '.html-document .doc-html-root{color-scheme:dark}',
    );
    expect(light('p { color-scheme: only dark }')).toBe('.html-document p{color-scheme:only dark}');
  });

  it('drops the properties that stop a reader from selecting text or clicking a highlight', () => {
    expect(
      light('p { user-select: none; -webkit-user-select: none; pointer-events: none; color: red }'),
    ).toBe('.html-document p{color:red}');
  });

  it('drops every declaration that loads from outside, however it is written', () => {
    const loading = [
      'background: url(https://example.com/a.png)',
      'background: url("https://example.com/a.png")',
      'background: u\\72l(https://example.com/a.png)',
      'background: \\75rl("https://example.com/a.png")',
      'background: image-set("a.png" 1x)',
      '--image: url(https://example.com/a.png)',
    ];
    for (const declaration of loading) {
      expect(light(`p { ${declaration}; color: red }`), declaration).toBe(
        '.html-document p{color:red}',
      );
    }
    expect(light('p { background: url(data:image/png;base64,AAAA) }')).toBe(
      '.html-document p{background:url(data:image/png;base64,AAAA)}',
    );
  });

  it('drops the at-rules that load CSS or reach the page', () => {
    expect(
      light(
        '@import url(site.css); @property --x { syntax: "*"; inherits: false } ' +
          '@scope (.card) { p { color: red } } p { a: b }',
      ),
    ).toBe('.html-document p{a:b}');
  });

  it('renames keyframes and cascade layers, and the animations that use them', () => {
    expect(
      light(
        '@keyframes spin { to { rotate: 1turn } } p { animation: spin 1s infinite } ' +
          '@layer base { p { a: b } }',
      ),
    ).toBe(
      '@keyframes doc-html-spin{to{rotate:1turn}}' +
        '.html-document p{animation:doc-html-spin 1s infinite}' +
        '@layer doc-html-base{.html-document p{a:b}}',
    );
    expect(light('@layer base, theme; @layer base { p { color: red } }')).toBe(
      '@layer doc-html-base, doc-html-theme;' + '@layer doc-html-base{.html-document p{color:red}}',
    );
    expect(
      light('@layer base.reset, base.theme; @layer base { @layer theme { p { a: b } } }'),
    ).toBe(
      '@layer doc-html-base.reset, doc-html-base.theme;' +
        '@layer doc-html-base{@layer theme{.html-document p{a:b}}}',
    );
    expect(light('@keyframes "spin" { to { a: b } } .x { animation-name: "spin" }')).toBe(
      '@keyframes doc-html-spin{to{a:b}}.html-document .x{animation-name:"doc-html-spin"}',
    );
  });

  it('renames the font families that @font-face rules declare, and the uses of them', () => {
    expect(
      light(
        '@font-face { font-family: "Inter Variable"; src: url(data:font/woff2;base64,AA) } ' +
          "p { font-family: 'Inter Variable', sans-serif } " +
          'h1 { font: bold 2em Inter Variable, serif } code { font-family: Menlo } ' +
          '@font-face { font-family: Brand; src: url(data:font/woff2;base64,AA) } ' +
          'em { font: 14px/normal Brand }',
      ),
    ).toBe(
      '@font-face{font-family:"doc-html-inter variable";src:url(data:font/woff2;base64,AA)}' +
        '.html-document p{font-family:"doc-html-inter variable",sans-serif}' +
        '.html-document h1{font:bold 2em"doc-html-inter variable",serif}' +
        '.html-document code{font-family:Menlo}' +
        '@font-face{font-family:"doc-html-brand";src:url(data:font/woff2;base64,AA)}' +
        '.html-document em{font:14px/normal"doc-html-brand"}',
    );
  });

  it('drops a top-level rule whose selector starts with a combinator, as a browser does', () => {
    const css =
      '~ section { color: red } + * { color: red } > p { color: red } p, ~ div { color: red } p { color: blue }';
    expect(light(css)).toBe('.html-document p{color:blue}');
    expect(light(`@media screen { ${css} }`)).toBe('.html-document p{color:blue}');
  });

  it('keeps @supports and @container rules, with their selectors inside the document', () => {
    expect(
      light(
        '@supports (display: grid) { header { display: none } } ' +
          '@container (min-width: 1px) { p { color: red } }',
      ),
    ).toBe(
      '@supports (display:grid){.html-document header{display:none}}' +
        '@container (min-width:1px){.html-document p{color:red}}',
    );
  });

  it('keeps a div selector from matching the elements in place of html and body', () => {
    const div = 'div:not(:where(.doc-html-root, .doc-html-body))';
    expect(light('div { padding: 1rem } body > div { margin: 0 }')).toBe(
      `.html-document ${div}{padding:1rem}` +
        `.html-document div:where(.doc-html-body)>${div}{margin:0}`,
    );
  });

  it('points a url(#id) in a custom property at the prefixed id, and drops an outside one', () => {
    expect(light('.x { --arrow: url(#arrow); marker-end: var(--arrow) }')).toBe(
      '.html-document .x{--doc-html-arrow:url(#user-content-arrow);marker-end:var(--doc-html-arrow)}',
    );
    expect(light('.x { --bg: url(https://example.com/a.png) }')).toBe('.html-document .x{}');
  });

  it('gives custom properties names of their own, where they are declared and read', () => {
    expect(
      light(
        ':root { --mark-bg: red } p { color: var(--ink, black); margin: calc(var( --gap ) * 2) }',
      ),
    ).toBe(
      '.html-document .doc-html-root{--doc-html-mark-bg:red}' +
        '.html-document p{color:var(--doc-html-ink,black);margin:calc(var(--doc-html-gap)*2)}',
    );
    expect(light('p { --a: var(--b, var(--c)); --a\\62 c: 1 }')).toBe(
      '.html-document p{--doc-html-a:var(--doc-html-b,var(--doc-html-c));--doc-html-abc:1}',
    );
  });

  it('stops nested media query lists from multiplying the CSS', () => {
    let css = 'p { color: red }';
    for (let level = 0; level < 25; level += 1) {
      css = `@media (min-width: 1px), (hover: hover) { ${css} }`;
    }
    expect(light(css).length).toBeLessThan(100_000);
  });

  it('keeps the selectors of a nested rule relative to its parent, inside the document', () => {
    expect(light('.card { & h2 { color: red } }')).toBe(
      '.html-document .card{:where(.html-document) & h2{color:red}}',
    );
  });

  it('gives a nested selector that uses & elsewhere than first an ancestor in the document', () => {
    expect(light('.x { &, :has(&), :not(&) { display: none } }')).toBe(
      '.html-document .x{:where(.html-document) &,:where(.html-document) :has(&),' +
        ':where(.html-document) :not(&){display:none}}',
    );
  });

  it('gives no ancestor to a nested selector that holds an & only inside an attribute value', () => {
    const ancestor = `:where(.${DOCUMENT_CLASS}) `;
    const kept = light('.x { a:hover[title="a&b"] { color: red } }');
    expect(kept).toBe('.html-document .x{a:hover[title="a&b"]{color:red}}');
    expect(kept).not.toContain(ancestor);
    expect(light('.x { &[title="a&b"] { color: red } }')).toContain(ancestor);
  });

  it('drops a nested declaration that holds a curly bracket and does not parse as a rule', () => {
    expect(light('.x { color: red; a: [ { } }')).toBe('.html-document .x{color:red}');
  });

  it('reads a nested rule that css-tree takes for a declaration as the rule it is', () => {
    expect(light('.x { div:has(&) { display: none } }')).toBe(
      '.html-document .x{:where(.html-document) div:not(:where(.doc-html-root, .doc-html-body)):has(&){display:none}}',
    );
    expect(light('.x { div:hover { color: red } }')).toBe(
      '.html-document .x{div:not(:where(.doc-html-root, .doc-html-body)):hover{color:red}}',
    );
  });
});
