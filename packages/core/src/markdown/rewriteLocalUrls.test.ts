/*
 * Copied from md-redline (https://github.com/dejuknow/md-redline) at commit
 * 250bd6a. THIRD_PARTY_NOTICES.md lists the file and any changes made to it.
 *
 * MIT License
 *
 * Copyright (c) 2026 Dennis Ju
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

import { describe, it, expect } from 'vitest';
import { posixDirname, classifyUrl, getExt } from './rewriteLocalUrls';

describe('posixDirname', () => {
  it('returns the parent of a file path', () => {
    expect(posixDirname('/Users/me/notes/file.md')).toBe('/Users/me/notes');
  });

  it('returns "/" for a root file', () => {
    expect(posixDirname('/file.md')).toBe('/');
  });

  it('returns "/" for "/"', () => {
    expect(posixDirname('/')).toBe('/');
  });

  it('handles trailing slash on a directory', () => {
    expect(posixDirname('/Users/me/notes/')).toBe('/Users/me');
  });
});

describe('classifyUrl', () => {
  it('classifies a non-file scheme as external', () => {
    expect(classifyUrl('https://example.com/x.png')).toEqual({ kind: 'external' });
    expect(classifyUrl('mailto:foo@bar')).toEqual({ kind: 'external' });
    expect(classifyUrl('data:image/png;base64,xxx')).toEqual({ kind: 'external' });
    expect(classifyUrl('tel:555')).toEqual({ kind: 'external' });
  });

  it('classifies a percent-encoded scheme as external (XSS regression)', () => {
    // [x](javascript%3aalert%281%29) — the colon is encoded so the literal
    // scheme regex misses it. The rewriter MUST still classify this as
    // external, otherwise it returns kind:'relative' and the rewriter
    // leaves the original href alone, which the browser then decodes on
    // click → script execution.
    expect(classifyUrl('javascript%3aalert%281%29')).toEqual({ kind: 'external' });
    expect(classifyUrl('JAVASCRIPT%3Aalert(1)')).toEqual({ kind: 'external' });
    expect(classifyUrl('data%3Atext/html,<script>alert(1)</script>')).toEqual({
      kind: 'external',
    });
    expect(classifyUrl('vbscript%3Amsgbox(1)')).toEqual({ kind: 'external' });
  });

  it('classifies a pure fragment as fragment', () => {
    expect(classifyUrl('#section')).toEqual({ kind: 'fragment' });
  });

  it('classifies protocol-relative URLs as external', () => {
    expect(classifyUrl('//cdn.example.com/x.png')).toEqual({ kind: 'external' });
  });

  it('classifies file:// URLs as absolute file paths', () => {
    expect(classifyUrl('file:///abs/path/x.png')).toEqual({
      kind: 'absolute',
      path: '/abs/path/x.png',
      fragment: undefined,
    });
  });

  it('classifies file:// URLs with a host as network-share paths', () => {
    expect(classifyUrl('file://host/share/x.png')).toEqual({
      kind: 'absolute',
      path: '//host/share/x.png',
      fragment: undefined,
    });
  });

  it('classifies POSIX-absolute paths as absolute', () => {
    expect(classifyUrl('/Users/me/img.png')).toEqual({
      kind: 'absolute',
      path: '/Users/me/img.png',
      fragment: undefined,
    });
  });

  it('classifies a relative path as relative', () => {
    expect(classifyUrl('./diagram.png')).toEqual({
      kind: 'relative',
      path: './diagram.png',
      fragment: undefined,
    });
    expect(classifyUrl('../assets/logo.svg')).toEqual({
      kind: 'relative',
      path: '../assets/logo.svg',
      fragment: undefined,
    });
    expect(classifyUrl('notes/feedback.md')).toEqual({
      kind: 'relative',
      path: 'notes/feedback.md',
      fragment: undefined,
    });
  });

  it('classifies Windows backslash paths as external (left alone)', () => {
    expect(classifyUrl('C:\\foo\\bar.png')).toEqual({ kind: 'external' });
  });

  it('separates fragment from relative paths', () => {
    expect(classifyUrl('./other.md#intro')).toEqual({
      kind: 'relative',
      path: './other.md',
      fragment: 'intro',
    });
  });

  it('separates fragment from absolute paths', () => {
    expect(classifyUrl('/abs/other.md#intro')).toEqual({
      kind: 'absolute',
      path: '/abs/other.md',
      fragment: 'intro',
    });
  });

  it('strips query strings from relative paths', () => {
    expect(classifyUrl('./img.png?v=2')).toEqual({
      kind: 'relative',
      path: './img.png',
      fragment: undefined,
    });
  });

  it('decodes percent-encoded paths', () => {
    expect(classifyUrl('./my%20file.md')).toEqual({
      kind: 'relative',
      path: './my file.md',
      fragment: undefined,
    });
  });

  it('reads an editor-style line suffix off a .md path', () => {
    expect(classifyUrl('/Users/me/bank.md:1700')).toEqual({
      kind: 'absolute',
      path: '/Users/me/bank.md',
      fragment: undefined,
      line: 1700,
    });
  });

  it('ignores the column in a .md:line:column suffix', () => {
    expect(classifyUrl('./bank.md:12:5')).toMatchObject({ kind: 'relative', line: 12 });
  });

  it('classifies a bare relative .md:N path as local, not a URL scheme', () => {
    expect(classifyUrl('bank.md:12')).toEqual({
      kind: 'relative',
      path: 'bank.md',
      fragment: undefined,
      line: 12,
    });
  });

  it('keeps the fragment after a line suffix', () => {
    expect(classifyUrl('/a/bank.md:12#intro')).toMatchObject({ line: 12, fragment: 'intro' });
  });

  it('reads a #L line fragment, ranges and columns included', () => {
    expect(classifyUrl('/a/bank.md#L40')).toMatchObject({ line: 40, fragment: undefined });
    expect(classifyUrl('/a/bank.md#L40-L52')).toMatchObject({ line: 40 });
    expect(classifyUrl('/a/bank.md#L40C3')).toMatchObject({ line: 40 });
  });

  it('leaves a heading fragment that only looks like a line alone', () => {
    expect(classifyUrl('/a/bank.md#l40')).toMatchObject({ fragment: 'l40' });
    expect(classifyUrl('/a/bank.md#l40')).not.toHaveProperty('line');
  });

  it('ignores line 0 and keeps no line', () => {
    expect(classifyUrl('/a/bank.md:0')).not.toHaveProperty('line');
  });

  it('does not read a line suffix off a non-.md path', () => {
    expect(classifyUrl('/a/script.ts:12')).toMatchObject({ path: '/a/script.ts:12' });
  });

  it('keeps an https URL with a .md:N tail external', () => {
    expect(classifyUrl('https://github.com/x/README.md:12')).toEqual({ kind: 'external' });
  });

  it('reads the line off a file:// .md URL', () => {
    expect(classifyUrl('file:///a/bank.md:9')).toMatchObject({
      kind: 'absolute',
      path: '/a/bank.md',
      line: 9,
    });
  });

  it('classifies an empty string as external (leave alone)', () => {
    expect(classifyUrl('')).toEqual({ kind: 'external' });
  });
});

describe('getExt', () => {
  it('returns empty string for a path with no extension', () => {
    expect(getExt('foo')).toBe('');
  });

  it('returns empty string for a dotfile like ".hidden"', () => {
    expect(getExt('.hidden')).toBe('');
  });

  it('returns empty string when the dot is in a directory segment', () => {
    expect(getExt('/foo.bar/baz')).toBe('');
  });

  it('returns the extension lowercased', () => {
    expect(getExt('/foo/bar.PNG')).toBe('.png');
  });

  it('returns the extension for a relative path', () => {
    expect(getExt('./diagram.svg')).toBe('.svg');
  });
});

import { unified } from 'unified';
import rehypeParse from 'rehype-parse';
import rehypeStringify from 'rehype-stringify';
import { resolveInRepository, rewriteLocalUrls } from './rewriteLocalUrls';

function runPlugin(html: string, filePath?: string): string {
  const file = unified()
    .use(rehypeParse, { fragment: true })
    .use(rewriteLocalUrls, { filePath })
    .use(rehypeStringify)
    .processSync(html);
  return String(file);
}

describe('resolveInRepository', () => {
  it('resolves a relative link against the linking document folder', () => {
    expect(
      resolveInRepository({ kind: 'relative', path: '../b/c.md', fragment: undefined }, 'docs/a'),
    ).toBe('docs/b/c.md');
  });

  it('starts a link that begins with a slash at the repository root', () => {
    expect(
      resolveInRepository({ kind: 'absolute', path: '/README.md', fragment: undefined }, 'docs/a'),
    ).toBe('README.md');
  });

  it('resolves nothing for a link that climbs above the repository root', () => {
    expect(
      resolveInRepository({ kind: 'relative', path: '../../x.md', fragment: undefined }, 'docs'),
    ).toBeNull();
    expect(
      resolveInRepository({ kind: 'absolute', path: '/../x.md', fragment: undefined }, 'docs'),
    ).toBeNull();
  });

  it('resolves nothing for a relative link without a document folder', () => {
    expect(
      resolveInRepository({ kind: 'relative', path: 'x.md', fragment: undefined }, null),
    ).toBeNull();
  });

  it('resolves a relative link from a document at the repository root', () => {
    expect(
      resolveInRepository({ kind: 'relative', path: './docs/x.md', fragment: undefined }, ''),
    ).toBe('docs/x.md');
  });
});

describe('rewriteLocalUrls plugin', () => {
  const FILE = 'docs/notes/index.md';

  it('leaves a relative image src as written', () => {
    const out = runPlugin('<img src="./diagram.png" alt="d">', FILE);
    expect(out).toContain('src="./diagram.png"');
  });

  it('leaves a parent-directory relative image src as written', () => {
    const out = runPlugin('<img src="../assets/logo.svg" alt="l">', FILE);
    expect(out).toContain('src="../assets/logo.svg"');
  });

  it('leaves an image src that starts at the repository root as written', () => {
    const out = runPlugin('<img src="/abs/img.png" alt="">', FILE);
    expect(out).toContain('src="/abs/img.png"');
  });

  it('keeps the fragment on an image src', () => {
    const out = runPlugin('<img src="./img.png#small" alt="">', FILE);
    expect(out).toContain('src="./img.png#small"');
  });

  it('leaves an https image src unchanged', () => {
    const out = runPlugin('<img src="https://example.com/x.png" alt="">', FILE);
    expect(out).toContain('src="https://example.com/x.png"');
  });

  it('leaves an image with a non-image extension alone', () => {
    const out = runPlugin('<img src="./script.sh" alt="">', FILE);
    expect(out).toContain('src="./script.sh"');
  });

  it('leaves an image with an uppercase extension as written', () => {
    const out = runPlugin('<img src="./PHOTO.JPG" alt="">', FILE);
    expect(out).toContain('src="./PHOTO.JPG"');
  });

  it('rewrites a relative .md anchor href to data attributes', () => {
    const out = runPlugin('<a href="./other.md">x</a>', FILE);
    expect(out).toContain('href="#"');
    expect(out).toContain('data-mdr-local-md="docs/notes/other.md"');
    expect(out).not.toContain('data-mdr-fragment');
  });

  it('preserves the fragment on a .md anchor', () => {
    const out = runPlugin('<a href="./other.md#intro">x</a>', FILE);
    expect(out).toContain('href="#"');
    expect(out).toContain('data-mdr-local-md="docs/notes/other.md"');
    expect(out).toContain('data-mdr-fragment="intro"');
  });

  it('rewrites a link to an HTML file as a link to a document of the review', () => {
    const out = runPlugin('<a href="./report.HTML#costs">x</a><a href="deck.htm">y</a>', FILE);
    expect(out).toContain('data-mdr-local-md="docs/notes/report.HTML"');
    expect(out).toContain('data-mdr-fragment="costs"');
    expect(out).toContain('data-mdr-local-md="docs/notes/deck.htm"');
  });

  it('resolves a .md anchor that starts with a slash from the repository root', () => {
    const out = runPlugin('<a href="/abs/other.md">x</a>', FILE);
    expect(out).toContain('href="#"');
    expect(out).toContain('data-mdr-local-md="abs/other.md"');
  });

  it('resolves a .md anchor in a parent folder', () => {
    const out = runPlugin('<a href="../../README.md">x</a>', FILE);
    expect(out).toContain('data-mdr-local-md="README.md"');
  });

  it('marks a .md anchor above the repository root as a file the review lacks', () => {
    const out = runPlugin('<a href="../../../outside.md">x</a>', FILE);
    expect(out).toContain('href="#"');
    expect(out).toContain('data-mdr-local-other="../../../outside.md"');
    expect(out).not.toContain('data-mdr-local-md');
  });

  it('marks a file:// .md anchor as a file the review lacks', () => {
    const out = runPlugin('<a href="file:///home/me/notes.md">x</a>', FILE);
    expect(out).toContain('href="#"');
    expect(out).toContain('data-mdr-local-other="/home/me/notes.md"');
    expect(out).not.toContain('data-mdr-local-md');
  });

  it('marks a file:// anchor with a host as a file the review lacks', () => {
    const out = runPlugin('<a href="file://fileserver/team/spec.pdf">x</a>', FILE);
    expect(out).toContain('href="#"');
    expect(out).toContain('data-mdr-local-other="//fileserver/team/spec.pdf"');
  });

  it('handles uppercase .MD case-insensitively', () => {
    const out = runPlugin('<a href="./OTHER.MD">x</a>', FILE);
    expect(out).toContain('data-mdr-local-md="docs/notes/OTHER.MD"');
  });

  it('marks a non-.md local anchor so a click cannot leave the review', () => {
    const out = runPlugin('<a href="./script.sh">x</a>', FILE);
    expect(out).toContain('href="#"');
    expect(out).toContain('data-mdr-local-other="docs/notes/script.sh"');
    expect(out).not.toContain('data-mdr-local-md');
  });

  it('keeps the fragment and line of a link to a repository file whose name lacks .md', () => {
    const withFragment = runPlugin('<a href="../../README#setup">x</a>', FILE);
    expect(withFragment).toContain('data-mdr-local-other="README"');
    expect(withFragment).toContain('data-mdr-fragment="setup"');
    const withLine = runPlugin('<a href="../../README#L12">x</a>', FILE);
    expect(withLine).toContain('data-mdr-line="12"');
  });

  it('gives a link above the repository root no fragment, because it opens nothing', () => {
    const out = runPlugin('<a href="../../../outside#setup">x</a>', FILE);
    expect(out).toContain('data-mdr-local-other="../../../outside"');
    expect(out).not.toContain('data-mdr-fragment');
  });

  it('marks a local folder link as one the review cannot open', () => {
    const out = runPlugin('<a href="/abs/docs/">x</a>', FILE);
    expect(out).toContain('href="#"');
    expect(out).toContain('data-mdr-local-other="abs/docs/"');
  });

  it('drops rewriter attributes that raw HTML wrote itself', () => {
    const out = runPlugin(
      '<a href="https://example.com" data-mdr-local-other="/etc/x" data-mdr-local-md="/a.md" data-mdr-line="3">x</a>',
      FILE,
    );
    expect(out).toContain('target="_blank"');
    expect(out).not.toContain('data-mdr-');
  });

  it('classifies an href the way the browser trims it', () => {
    const out = runPlugin('<a href=" //example.com/file.txt">x</a>', FILE);
    expect(out).toContain('target="_blank"');
    expect(out).not.toContain('data-mdr-local-other');
  });

  it('marks a query-only link as a link to the document itself', () => {
    const out = runPlugin('<a href="?tab=2">x</a>', 'docs/design.md');
    expect(out).toContain('href="#"');
    expect(out).toContain('data-mdr-local-md="docs/design.md"');
  });

  it('keeps the fragment of a query-only link to the document itself', () => {
    const out = runPlugin('<a href="?plain=1#setup">x</a>', 'docs/design.md');
    expect(out).toContain('href="#"');
    expect(out).toContain('data-mdr-local-md="docs/design.md"');
    expect(out).toContain('data-mdr-fragment="setup"');
  });

  it('leaves a query-only link as written when the document has no path', () => {
    expect(runPlugin('<a href="?tab=2">x</a>')).toContain('href="?tab=2"');
  });

  it('marks a site-root link as one the review cannot open', () => {
    for (const href of ['/', '/?file=/abs/a.md']) {
      const out = runPlugin(`<a href="${href}">x</a>`, FILE);
      expect(out).toContain('href="#"');
      expect(out).toContain('data-mdr-local-other="/"');
      expect(out).not.toContain('data-mdr-local-md');
    }
  });

  it('carries the line of an editor-style .md:N link', () => {
    const out = runPlugin('<a href="/abs/bank.md:1700">x</a>', FILE);
    expect(out).toContain('href="#"');
    expect(out).toContain('data-mdr-local-md="abs/bank.md"');
    expect(out).toContain('data-mdr-line="1700"');
  });

  it('carries the line of a relative .md:N link', () => {
    const out = runPlugin('<a href="other.md:12">x</a>', FILE);
    expect(out).toContain('data-mdr-local-md="docs/notes/other.md"');
    expect(out).toContain('data-mdr-line="12"');
  });

  it('carries the line of a #L12 link and drops it as a fragment', () => {
    const out = runPlugin('<a href="./other.md#L12">x</a>', FILE);
    expect(out).toContain('data-mdr-line="12"');
    expect(out).not.toContain('data-mdr-fragment');
  });

  it('opens an https anchor in a new tab with safe rel', () => {
    const out = runPlugin('<a href="https://example.com">x</a>', FILE);
    expect(out).toContain('href="https://example.com"');
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noopener noreferrer"');
  });

  it('opens an http anchor in a new tab', () => {
    const out = runPlugin('<a href="http://example.com">x</a>', FILE);
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noopener noreferrer"');
  });

  it('opens a protocol-relative anchor in a new tab', () => {
    const out = runPlugin('<a href="//cdn.example.com/page">x</a>', FILE);
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noopener noreferrer"');
  });

  it('leaves a mailto anchor in the same tab', () => {
    const out = runPlugin('<a href="mailto:foo@bar.com">x</a>', FILE);
    expect(out).toContain('href="mailto:foo@bar.com"');
    expect(out).not.toContain('target="_blank"');
  });

  it('leaves a tel anchor in the same tab', () => {
    const out = runPlugin('<a href="tel:555-1234">x</a>', FILE);
    expect(out).toContain('href="tel:555-1234"');
    expect(out).not.toContain('target="_blank"');
  });

  it('does not add target=_blank to local .md links', () => {
    const out = runPlugin('<a href="./other.md">x</a>', FILE);
    expect(out).not.toContain('target="_blank"');
  });

  it('leaves a fragment-only anchor unchanged', () => {
    const out = runPlugin('<a href="#section">x</a>', FILE);
    expect(out).toContain('href="#section"');
  });

  it('handles percent-encoded paths', () => {
    const out = runPlugin('<a href="./my%20file.md">x</a>', FILE);
    expect(out).toContain('data-mdr-local-md="docs/notes/my file.md"');
  });

  it('resolves a relative .md anchor from a document at the repository root', () => {
    const out = runPlugin('<a href="docs/plan.md">x</a>', 'README.md');
    expect(out).toContain('data-mdr-local-md="docs/plan.md"');
  });

  it('no-ops relative paths when filePath is undefined', () => {
    const out = runPlugin('<a href="./other.md">x</a>');
    expect(out).toContain('href="./other.md"');
    expect(out).not.toContain('data-mdr-local');
  });

  it('still resolves links from the repository root when filePath is undefined', () => {
    const out = runPlugin('<a href="/abs/other.md">x</a>');
    expect(out).toContain('data-mdr-local-md="abs/other.md"');
  });

  it('leaves an anchor without href alone', () => {
    const out = runPlugin('<a>just text</a>', FILE);
    expect(out).toContain('<a>just text</a>');
  });

  it('leaves an image without src alone', () => {
    const out = runPlugin('<img alt="">', FILE);
    expect(out).toContain('<img alt="">');
  });
});
