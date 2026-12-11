import { describe, expect, it } from 'vitest';
import { htmlFormat, readHtmlQuote } from './plugin';

function render(body: string, head = '') {
  const source = `<!doctype html><html lang="en"><head>${head}</head><body>${body}</body></html>`;
  return { source, ...htmlFormat.render(source) };
}

describe('rendering an HTML document', () => {
  it('puts the body inside two elements that stand for html and body, keeping their attributes', () => {
    const { html } = render('<p>Hello</p>');
    expect(html).toMatch(/^<div lang="en" class="doc-html-root"><div class="doc-html-body">/);
  });

  it('drops the head, so its title, styles and links show nowhere', () => {
    const { html, rendered } = render(
      '<style>p{color:red}</style><p>Body</p>',
      '<title>Title</title><meta charset="utf-8"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter"><style>h1{}</style>',
    );
    expect(rendered.text).toBe('Body');
    expect(html).not.toMatch(/<(title|meta|link|style)/);
  });

  it('keeps whitespace between tags in the rendered text, as the browser does', () => {
    const { rendered } = render('<ul>\n  <li>One</li>\n  <li>Two</li>\n</ul>');
    expect(rendered.text).toBe('\n  One\n  Two\n');
  });

  it('traces a character reference to the whole reference', () => {
    const { source, rendered } = render('<p>A &amp; B</p>');
    const at = rendered.text.indexOf('&');
    const span = htmlFormat.sourceSpan(rendered, at, at + 1)!;
    expect(source.slice(span.start, span.end)).toBe('&amp;');
  });

  it('drops scripts, embedded content, form controls and event handlers', () => {
    const { html, rendered } = render(
      '<script>alert(1)</script><iframe src="x"></iframe><canvas>c</canvas>' +
        '<button>Press</button><input value="v"><p onclick="alert(1)">Text</p>' +
        '<a href="javascript:alert(1)">Link</a>',
    );
    expect(html).not.toMatch(/script|iframe|canvas|button|input|onclick|javascript/);
    expect(rendered.text).toBe('TextLink');
  });

  it("keeps the document's own data attributes and drops the ones the page reserves", () => {
    const { html } = render(
      '<table><tr><td data-l="Cost">1</td></tr></table><p data-comment-ids="c_1" data-diff-added="" data-src-start="0" data-active="">x</p>',
    );
    expect(html).toContain('data-l="Cost"');
    expect(html).not.toMatch(/data-comment-ids|data-diff-added|data-active|data-src-start="0"/);
  });

  it("drops the document's own theme, which the page sets in its place", () => {
    const source = '<!doctype html><html data-theme="dark"><body><p>x</p></body></html>';
    expect(htmlFormat.render(source).html).not.toContain('data-theme');
  });

  it('points every reference to an id at the prefixed id', () => {
    const { html } = render(
      '<a href="#costs">Costs</a><h2 id="costs">Costs</h2>' +
        '<svg id="map"><defs><marker id="arrow"></marker><linearGradient id="shade"></linearGradient></defs>' +
        '<line marker-end="url(#arrow)"></line><use href="#arrow"></use>' +
        '<rect style="fill: url(#shade)"></rect></svg>',
    );
    expect(html).toContain('href="#user-content-costs"');
    expect(html).toContain('id="user-content-costs"');
    expect(html).toContain('marker-end="url(#user-content-arrow)"');
    expect(html).toContain('<use href="#user-content-arrow">');
    expect(html).toContain('fill: url(#user-content-shade)');
  });

  it('leaves a reference to an id the document lacks as written', () => {
    const { html } = render('<a href="#nowhere">x</a>');
    expect(html).toContain('href="#nowhere"');
  });

  it('loads nothing from outside through CSS or a use element', () => {
    const { html } = render(
      '<p style="background: url(https://example.com/x.png)">x</p>' +
        '<p style="background: url(data:image/png;base64,AA==)">y</p>' +
        '<svg id="s"><use href="other.svg#shape"></use></svg>',
    );
    expect(html).toContain('background: none');
    expect(html).toContain('url(data:image/png;base64,AA==)');
    expect(html).not.toContain('other.svg');
  });

  it('draws a pre element with the class mermaid as a diagram', () => {
    const { source, html, rendered } = render('<pre class="mermaid">graph LR\n  A --> B</pre>');
    expect(html).toContain('<code class="language-mermaid">graph LR\n  A --> B</code>');
    expect(rendered.diagrams).toHaveLength(1);
    const [diagram] = rendered.diagrams;
    expect(rendered.text.slice(diagram.start, diagram.end)).toBe('graph LR\n  A --> B');
    expect(source.slice(diagram.span.start, diagram.span.end)).toBe(
      '<pre class="mermaid">graph LR\n  A --> B</pre>',
    );
  });
});

/** Every source offset of the rendered text, as the source characters each character came from. */
function traced(
  source: string,
  rendered: { text: string; sourceStart: Int32Array; sourceEnd: Int32Array },
) {
  return Array.from(rendered.text, (character, i) => [
    character,
    rendered.sourceStart[i] === -1
      ? null
      : source.slice(rendered.sourceStart[i], rendered.sourceEnd[i]),
  ]);
}

describe('local links in an HTML document', () => {
  it('keep the attributes that open the file or the document', () => {
    const { html } = htmlFormat.render('<a href="./other.md#x">o</a> <a href="pic.pdf">p</a>', {
      path: 'docs/r.html',
    });
    expect(html).toContain('data-mdr-local-md="docs/other.md"');
    expect(html).toContain('data-mdr-fragment="x"');
    expect(html).toContain('data-mdr-local-other="docs/pic.pdf"');
  });

  it('drop a link attribute that only core may write', () => {
    const { html } = htmlFormat.render(
      '<a href="https://example.com" data-mdr-local-md="docs/x.md">e</a>',
      { path: 'docs/r.html' },
    );
    expect(html).not.toContain('data-mdr-local-md');
  });
});

describe('the CSS and fonts of an HTML document', () => {
  it("collects every style element's text in source order, an inline SVG's included", () => {
    const { css } = render(
      '<style>p{color:red}</style><svg id="s"><style>.n{fill:blue}</style></svg>',
      '<style>h1{margin:0}</style>',
    );
    expect(css).toBe('h1{margin:0}\np{color:red}\n.n{fill:blue}');
  });

  it('collects the Google Fonts stylesheets it links, once each, and no other stylesheet', () => {
    const inter = 'https://fonts.googleapis.com/css2?family=Inter';
    const { fonts } = render(
      '',
      `<link rel="stylesheet" href="${inter}"><link rel="stylesheet" href="${inter}">` +
        '<link rel="stylesheet" href="https://example.com/site.css">' +
        '<link rel="preconnect" href="https://fonts.googleapis.com/">',
    );
    expect(fonts).toEqual([inter]);
  });

  it('loads a font address as one value, whatever a newline in the href would join to it', () => {
    const { fonts } = render(
      '',
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=A\nhttps://evil.example/x.css">',
    );
    expect(fonts.length).toBeGreaterThan(0);
    for (const font of fonts) {
      expect(font.startsWith('https://fonts.googleapis.com/')).toBe(true);
      expect(font).not.toContain('\n');
      expect(font.startsWith('https://evil.example')).toBe(false);
    }
  });

  it('keeps the media condition of a style element as an @media rule', () => {
    expect(render('<style media="print">p{color:red}</style>').css).toContain('@media print {');
    expect(render('<style media="all">p{color:red}</style>').css).toBe('p{color:red}');
    expect(render('<style>p{color:red}</style>').css).toBe('p{color:red}');
    expect(render('<style media="x{}">p{color:red}</style>').css).toBe('');
    for (const media of ['(min-width: 600px', '[x', '/* x']) {
      const unclosed = `<style media="${media}">a{color:red}</style><style>p{color:blue}</style>`;
      expect(render(unclosed).css).toBe('p{color:blue}');
    }
  });

  it('gives no CSS and no fonts for a document without them', () => {
    const { css, fonts } = render('<p>Plain</p>');
    expect({ css, fonts }).toEqual({ css: '', fonts: [] });
  });
});

describe('the images and styles of an HTML document', () => {
  it('keep an image with a data address or a relative path, and drop a remote one', () => {
    const { html } = render(
      '<img src="https://example.com/a.png" alt="a"><img src="//example.com/b.png" alt="b">' +
        '<img src="data:image/png;base64,AA==" alt="c"><img src="figures/d.png" alt="d">',
    );
    expect(html).not.toContain('example.com');
    expect(html).toContain('src="data:image/png;base64,AA=="');
    expect(html).toContain('src="figures/d.png"');
  });

  it.each([
    ['a CSS escape in the function name', 'background:\\75 rl(https://evil.example/a.png)'],
    ['an escape inside the function name', 'background:u\\72l(https://evil.example/a.png)'],
    ['an image-set string', "background-image:image-set('https://evil.example/b.png' 1x)"],
    [
      'a comment that hides a second url',
      "background:url('data:,'/**/),url('https://evil.example/p.png')",
    ],
    ['a url that never closes', 'background:url(https://evil.example/p.png'],
  ])('load nothing from outside through %s', (_name, style) => {
    const { html } = render(`<p style="${style}">x</p>`);
    expect(html).not.toContain('evil.example');
  });

  it('drops an SVG paint attribute that loads from outside', () => {
    const { html } = render('<svg><rect fill="url(https://evil.example/p.svg#a)"></rect></svg>');
    expect(html).not.toContain('evil.example');
  });

  it('drops the styles that stop a reader from selecting text or clicking a highlight', () => {
    const { html } = render(
      '<div style="user-select: none; color: red">a</div><p style="pointer-events:none">b</p>',
    );
    expect(html).toContain('color: red');
    expect(html).not.toMatch(/user-select|pointer-events/);
    expect(html).toMatch(/<p(?! style)[^>]*>b<\/p>/);
  });

  it('gives the custom properties of a style attribute names of their own', () => {
    const { html } = render(
      '<p style="--mark-bg: red; color: var(--ink, black); --accent: blue">a</p>' +
        '<svg><rect fill="var(--accent)"></rect></svg>',
    );
    expect(html).toContain(
      'style="--doc-html-mark-bg: red; color: var(--doc-html-ink, black); --doc-html-accent: blue"',
    );
    expect(html).toContain('fill="var(--doc-html-accent)"');
    expect(html).not.toMatch(/--(?!doc-html-)/);
  });
});

describe('the text of an HTML document', () => {
  it('drops the newlines at the start of a pre element, and traces each character', () => {
    const { source, rendered } = render('<pre>\n\nfirst\nsecond</pre>');
    expect(rendered.text).toBe('first\nsecond');
    for (const [character, from] of traced(source, rendered)) expect(from).toBe(character);
  });

  it('traces a reference that stands for a line break and one without a semicolon', () => {
    const lines = render('<p>a&#10;b c</p>');
    expect(lines.rendered.text).toBe('a\nb c');
    for (const [character, from] of traced(lines.source, lines.rendered)) {
      expect(from).toEqual(character === '\n' ? '&#10;' : character);
    }
    const legacy = render('<p>&copy 2026 later</p>');
    expect(legacy.rendered.text).toBe('\u00a9 2026 later');
    const sources = traced(legacy.source, legacy.rendered).map(([, from]) => from);
    expect(sources).not.toContain(null);
    expect(sources[0]).toBe('&copy');
  });

  it('traces a numeric reference without its semicolon', () => {
    for (const [body, reference] of [
      ['<p>&#169 2026 later</p>', '&#169'],
      ['<p>&#xA9 2026</p>', '&#xA9'],
    ]) {
      const result = render(body);
      expect(result.rendered.text.startsWith('\u00a9 2026')).toBe(true);
      const sources = traced(result.source, result.rendered).map(([, from]) => from);
      expect(sources).not.toContain(null);
      expect(sources[0]).toBe(reference);
    }
  });

  it('traces a reference to a C1 control code point as the HTML parser decodes it', () => {
    const { source, rendered } = render('<p>2020&#150;2024 &#146;s results</p>');
    expect(rendered.text).toBe('2020\u20132024 \u2019s results');
    const sources = traced(source, rendered).map(([, from]) => from);
    expect(sources).not.toContain(null);
    expect(sources[4]).toBe('&#150;');
    expect(sources[10]).toBe('&#146;');
  });

  it('traces the text around a tag that the parser dropped', () => {
    const inline = render('<p>one <th>two</th> three</p>');
    expect(inline.rendered.text).toBe('one two three');
    for (const [character, from] of traced(inline.source, inline.rendered)) {
      expect(from).toBe(character);
    }
    const lineBreak = render('<p>one<th>\ntwo</p>');
    expect(lineBreak.rendered.text).toBe('one\ntwo');
    for (const [character, from] of traced(lineBreak.source, lineBreak.rendered)) {
      expect(from).toBe(character);
    }
  });
});

describe('the diff units of an HTML document', () => {
  function units(body: string) {
    const { rendered, units } = render(body);
    return units.map((unit) => ({
      kind: unit.kind,
      compare: unit.compare,
      text: rendered.text.slice(unit.start, unit.end),
    }));
  }

  it('are the innermost blocks, inside any wrapper', () => {
    expect(units('<main><section><h2>Title</h2><p>Text</p></section></main>')).toEqual([
      { kind: 'h2', compare: 'words', text: 'Title' },
      { kind: 'p', compare: 'words', text: 'Text' },
    ]);
  });

  it('take a block with text of its own and blocks inside it as one unit', () => {
    expect(units('<div>Note<p>inside</p></div>')).toEqual([
      { kind: 'div', compare: 'words', text: 'Noteinside' },
    ]);
  });

  it('take a table row as one unit whose kind counts its cells', () => {
    expect(
      units('<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>'),
    ).toEqual([
      { kind: 'tr:2', compare: 'words', text: 'AB' },
      { kind: 'tr:2', compare: 'words', text: '12' },
    ]);
  });

  it('compare code by lines, and a diagram and an inline SVG only as a whole', () => {
    expect(
      units(
        '<pre>a\nb</pre><pre class="mermaid">graph LR</pre><svg id="s"><text>Label</text></svg>',
      ),
    ).toEqual([
      { kind: 'code', compare: 'lines', text: 'a\nb' },
      { kind: 'diagram', compare: 'whole', text: 'graph LR' },
      { kind: 'svg', compare: 'whole', text: 'Label' },
    ]);
  });

  it('mark each unit element for the page, and give the start tags that hold it', () => {
    const { html, units: list } = render('<table class="t"><tr><td>1</td></tr></table>');
    expect(html).toContain('<tr data-src-start=');
    expect(html).toMatch(/<tr [^>]*data-diff-unit=""/);
    expect(list[0].context).toEqual([
      '<div lang="en" class="doc-html-root">',
      '<div class="doc-html-body">',
      '<table class="t">',
      '<tbody>',
    ]);
  });
});

describe('readHtmlQuote', () => {
  it('reads a quote copied from the source as its text', () => {
    expect(readHtmlQuote('<b>12%</b> &amp; rising')).toEqual(['12% & rising']);
  });

  it('gives no reading when the quote reads as itself', () => {
    expect(readHtmlQuote('plain words')).toEqual([]);
  });
});
