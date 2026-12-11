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

/**
 * A hand-rolled POSIX dirname. The rewriter runs in the browser and must not
 * depend on Node's `path` module. Repository paths always use `/`.
 */
export function posixDirname(p: string): string {
  if (p === '/' || p === '') return '/';
  // Strip a single trailing slash so '/foo/bar/' → '/foo'
  const stripped = p.endsWith('/') ? p.slice(0, -1) : p;
  const idx = stripped.lastIndexOf('/');
  if (idx < 0) return '.';
  if (idx === 0) return '/';
  return stripped.slice(0, idx);
}

export type ClassifiedUrl = { kind: 'external' } | { kind: 'fragment' } | LocalUrl;

export type LocalUrl = {
  kind: 'absolute' | 'relative';
  path: string;
  fragment: string | undefined;
  /** 1-based source line the link points at, from `file.md:12` or `#L12`. */
  line?: number;
};

/**
 * An editor-style line suffix on a Markdown path: `notes.md:12`, or
 * `notes.md:12:5` with a column (ignored). Agents write file links this way.
 * Only digits count, so a filename that merely contains a colon is untouched.
 */
const MD_LINE_SUFFIX = /^([^?#]*\.md):(\d+)(?::\d+)?(?=[?#]|$)/i;

/** A GitHub-style line fragment: `#L12`, `#L12C5`, or a range `#L12-L20`. */
const LINE_FRAGMENT = /^L(\d+)(?:C\d+)?(?:-L?\d+(?:C\d+)?)?$/;

/**
 * The URL a browser actually follows for an href: it drops leading and
 * trailing C0 controls and spaces, and every tab and line break. Classifying
 * the written string instead would read ` //host/a.txt` as a local path.
 */
export function browserTrimUrl(url: string): string {
  // eslint-disable-next-line no-control-regex
  return url.replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, '').replace(/[\t\n\r]/g, '');
}

function toLine(digits: string): number | undefined {
  const n = Number(digits);
  return Number.isSafeInteger(n) && n >= 1 ? n : undefined;
}

/**
 * Classify a URL string from a markdown link or image. Returns the kind
 * plus the decoded filesystem path and fragment for local kinds, and the line
 * a `.md` link points at when it names one.
 */
export function classifyUrl(rawUrl: string): ClassifiedUrl {
  const url = browserTrimUrl(rawUrl);
  // Strip a `:12` line suffix before anything else: left on, `notes.md:12`
  // reads as a URL with the scheme `notes.md:`. A real URL keeps its scheme
  // after the strip (`https://x/a.md`) and still classifies as external.
  const suffix = url.match(MD_LINE_SUFFIX);
  const base = classifyBareUrl(suffix ? suffix[1] + url.slice(suffix[0].length) : url);
  if (base.kind !== 'absolute' && base.kind !== 'relative') return base;
  const fromFragment = base.fragment?.match(LINE_FRAGMENT);
  const line = suffix ? toLine(suffix[2]) : fromFragment ? toLine(fromFragment[1]) : undefined;
  if (line === undefined) return base;
  // A line fragment is a position, not a heading id; it travels as the line.
  return { ...base, fragment: fromFragment ? undefined : base.fragment, line };
}

function classifyBareUrl(url: string): ClassifiedUrl {
  if (url === '') return { kind: 'external' };
  if (url.startsWith('#')) return { kind: 'fragment' };
  if (url.startsWith('//')) return { kind: 'external' };

  // file:// URLs become absolute filesystem paths.
  // file:///abs/path → path starts with '/' (valid absolute).
  // file://host/path → a network share, kept as the UNC-style path //host/path.
  // A browser won't follow either from the review page, so both stay local.
  if (url.startsWith('file://')) {
    const stripped = url.slice('file://'.length);
    const { path, fragment } = splitFragment(stripped);
    const { path: noQuery } = splitQuery(path);
    const decoded = safeDecode(noQuery);
    return { kind: 'absolute', path: decoded.startsWith('/') ? decoded : `//${decoded}`, fragment };
  }

  // Any other scheme (https:, mailto:, data:, tel:, etc.) is external.
  // Match a leading "scheme:" before the first slash.
  const schemeMatch = url.match(/^[a-zA-Z][a-zA-Z0-9+.-]*:/);
  if (schemeMatch) return { kind: 'external' };

  // Windows backslash paths fall through here. Left alone.
  if (url.includes('\\')) return { kind: 'external' };

  const { path, fragment } = splitFragment(url);
  const { path: noQuery } = splitQuery(path);
  const decoded = safeDecode(noQuery);

  // Re-check for a scheme on the decoded path. A markdown link like
  // `[x](javascript%3aalert%281%29)` is not detected as having a scheme by
  // the pre-decode regex above (because `:` is encoded as `%3a`), but the
  // browser will decode it on click. Treat anything that decodes to a
  // scheme-prefixed string as external so the rewriter does not stamp our
  // own data attrs onto it. The HTML sanitizer's URL allowlist will then
  // strip the dangerous href on its way out.
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(decoded)) {
    return { kind: 'external' };
  }

  if (decoded.startsWith('/')) {
    return { kind: 'absolute', path: decoded, fragment };
  }
  return { kind: 'relative', path: decoded, fragment };
}

function splitFragment(s: string): { path: string; fragment: string | undefined } {
  const idx = s.indexOf('#');
  if (idx < 0) return { path: s, fragment: undefined };
  return { path: s.slice(0, idx), fragment: s.slice(idx + 1) || undefined };
}

function splitQuery(s: string): { path: string; query: string | undefined } {
  const idx = s.indexOf('?');
  if (idx < 0) return { path: s, query: undefined };
  return { path: s.slice(0, idx), query: s.slice(idx + 1) || undefined };
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

import type { Plugin } from 'unified';
import type { Root, Element } from 'hast';
import { visit } from 'unist-util-visit';

interface Options {
  /**
   * The document's path from its repository's root, such as `docs/design.md`.
   * Relative links resolve against its folder.
   */
  filePath?: string;
}

export function getExt(p: string): string {
  const idx = p.lastIndexOf('.');
  // Reject "no extension" (idx < 0) and pure dotfiles like ".hidden" (idx === 0)
  if (idx <= 0) return '';
  // Guard against a dot in a directory segment
  if (p.lastIndexOf('/') > idx) return '';
  return p.slice(idx).toLowerCase();
}

/**
 * Resolve a local link to a path from the repository's root, such as
 * `docs/plan.md`, or return null when it can't be resolved.
 *
 * - A link that starts with `/` starts at the repository's root, as on GitHub.
 * - A relative link resolves against `baseDir`, the linking document's folder
 *   from the root. Without a `baseDir` it can't be resolved.
 * - A link that climbs above the root can't be resolved, so it can never open
 *   a document it doesn't name.
 */
export function resolveInRepository(classified: LocalUrl, baseDir: string | null): string | null {
  let joined: string;
  if (classified.kind === 'absolute') {
    joined = classified.path;
  } else if (baseDir == null) {
    return null;
  } else {
    joined = `${baseDir}/${classified.path}`;
  }
  const out: string[] = [];
  for (const segment of joined.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (out.length === 0) return null;
      out.pop();
      continue;
    }
    out.push(segment);
  }
  const trailingSlash = joined.endsWith('/') && out.length > 0 ? '/' : '';
  return out.join('/') + trailingSlash;
}

/**
 * The extensions of the files that open as documents of the review: markdown,
 * and from milestone 4 HTML.
 */
const DOCUMENT_EXTENSIONS = new Set(['.md', '.html', '.htm']);

/** The attributes only this rewriter may set; the viewers act on them. */
const REWRITER_ATTRS = ['dataMdrLocalMd', 'dataMdrFragment', 'dataMdrLine', 'dataMdrLocalOther'];

function rewriteAnchor(node: Element, baseDir: string | null, fileName: string | null): void {
  const props = node.properties ?? {};
  // Raw HTML in the document can write these too, and sanitize lets them
  // through (they are on its allowlist for this rewriter's sake). Drop them
  // first, so a click is handled as a local link only when it is one.
  for (const attr of REWRITER_ATTRS) delete props[attr];
  node.properties = props;
  const rawHref = props['href'];
  if (typeof rawHref !== 'string') return;
  const href = browserTrimUrl(rawHref);

  const linked = classifyUrl(href);

  // External http(s) and protocol-relative links open in a new tab.
  // mailto:, tel:, data:, etc. are left alone. A new tab makes no sense for them.
  if (linked.kind === 'external') {
    if (/^(https?:\/\/|\/\/)/i.test(href)) {
      props['target'] = '_blank';
      props['rel'] = 'noopener noreferrer';
      node.properties = props;
    }
    return;
  }

  if (linked.kind !== 'absolute' && linked.kind !== 'relative') return;

  // A query-only link (`?tab=2`) names the document itself, so it links to the
  // document's own file name. A link to the site's root (`/`) falls through
  // and counts as a link to a file the review does not hold.
  const classified: LocalUrl =
    linked.kind === 'relative' && linked.path === '' && fileName != null
      ? { ...linked, path: fileName }
      : linked;

  // A relative path with no document path to resolve it against is left as
  // written. A query-only link in a document with no path counts here too.
  if (classified.kind === 'relative' && baseDir == null) return;

  // Otherwise a local link always loses its href: left on, the browser
  // resolves it against the review page's own address and leaves the review.
  props['href'] = '#';

  // A file:// URL names a file on someone's disk, not a repository path, and
  // a link above the repository's root names nothing in the repository. The
  // click explains that the review doesn't hold the file.
  const inRepository = /^file:/i.test(href) ? null : resolveInRepository(classified, baseDir);
  // The repository's root itself, an empty path, names no file either.
  if (!inRepository) {
    props['dataMdrLocalOther'] = classified.path;
    node.properties = props;
    return;
  }

  // A file in the repository may be a document the review holds even when its
  // name doesn't end in .md, such as README, so it keeps its fragment and line
  // for the web client to open.
  if (DOCUMENT_EXTENSIONS.has(getExt(classified.path).toLowerCase())) {
    props['dataMdrLocalMd'] = inRepository;
  } else {
    props['dataMdrLocalOther'] = inRepository;
  }
  if (classified.fragment) {
    props['dataMdrFragment'] = classified.fragment;
  }
  if (classified.line !== undefined) {
    props['dataMdrLine'] = String(classified.line);
  }
  node.properties = props;
}

/**
 * Mark local links for the web client. A link to a markdown or HTML file in the
 * same repository gets the file's path from the repository's root in
 * `data-mdr-local-md`, and any other local link gets `data-mdr-local-other`.
 * Both lose their href. A link to a file in the repository keeps its fragment
 * and line, whatever the file's name. Images stay as written.
 */
export const rewriteLocalUrls: Plugin<[Options?], Root> = (options) => {
  const filePath = options?.filePath;
  const baseDir = filePath == null ? null : filePath.includes('/') ? posixDirname(filePath) : '';
  const fileName = filePath == null ? null : filePath.slice(filePath.lastIndexOf('/') + 1);

  return (tree) => {
    visit(tree, 'element', (node: Element) => {
      if (node.tagName === 'a') rewriteAnchor(node, baseDir, fileName);
    });
  };
};
