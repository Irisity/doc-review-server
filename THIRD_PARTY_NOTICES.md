# Third-party notices

## md-redline

Some files in this repository are copied from
[md-redline](https://github.com/dejuknow/md-redline) at commit `250bd6a`. Each
copied file keeps md-redline's copyright and permission notice at its top, and
keeps it after any change. md-redline's licence follows the list of files.

### Copied files

Each entry names the md-redline code first and this repository's copy second.

- `src/markdown/pipeline.ts` is `packages/core/src/markdown/pipeline.ts`. The
  copy has these changes:
  - It drops the code for md-redline's in-file comment markers. That covers the
    check that hid a malformed marker and the search for hidden HTML comments
    that placed markers.
  - It drops the `keepLineBreaks` option and remark-breaks, because a single
    line break inside a paragraph renders as a space.
  - It keeps the source position of each frontmatter block and each rendered
    HTML comment on the element it renders as, so rendered text inside them
    can be traced to the source.
  - It adds `renderMarkdownTree`, which returns the final tree with the HTML.
  - Its comments describe doc-review's source mapping where md-redline's
    described marker anchoring. They also drop md-redline's references to its
    own settings and style sheet.
- `src/markdown/pipeline.test.ts` is
  `packages/core/src/markdown/pipeline.test.ts`. The copy has these changes:
  - It drops the tests for comment markers and for `keepLineBreaks`.
  - It reads the comment prefixes from `hidden-comment-prefixes.ts`.
  - It rewrites one code comment to describe doc-review's source mapping where
    md-redline's described comment anchoring.
  - Its link and image tests give the document's path from the repository's
    root, and they expect the link rewriter's changes listed below.
- `src/markdown/rewriteLocalUrls.ts` and its test are
  `packages/core/src/markdown/rewriteLocalUrls.ts` and its test. The copy has
  these changes:
  - It takes the document's path from its repository's root, and it gives each
    link to another file as a path from that root. A link that starts with `/`
    starts at the root.
  - It exports the `LocalUrl` type.
  - It adds `resolveInRepository`, which resolves a link to a path from the
    root. A link that climbs above the root, and a `file://` link, get
    `data-mdr-local-other`, so they never open a document in the review.
  - A query-only link, such as `?tab=2`, counts as a link to the document's own
    file. A link to the site's root gets `data-mdr-local-other` with the value
    `/`, so neither leaves the review.
  - It leaves images as written, and it drops md-redline's asset address.
  - It drops the conversion of Windows paths, and `posixResolve`, which
    `resolveInRepository` replaces.
  - Its tests follow those changes. They drop the tests of `posixResolve` and
    of document paths that hold backslashes, which the server refuses. They
    replace the test that left a query-only link and a site-root link as
    written with tests of the new handling.
- The tool list in `src/lib/settings.ts` is
  `packages/core/src/markdown/hidden-comment-prefixes.ts`. The copy keeps the
  table of tools, with each tool's id, label and comment prefixes. It drops the
  rest of the settings. The server and every browser read the same fixed list.
- `src/lib/visible-text.ts` and its test are
  `packages/web/src/lib/visible-text.ts` and its test, unchanged.
- `src/lib/sanitize-html.ts` and its test are
  `packages/web/src/lib/sanitize-html.ts` and its test. The test imports the
  pipeline from `@doc-review/core`. Its local-link test gives the document's
  path from the repository's root, and it adds a test that the sanitizer keeps
  the classes code highlighting adds.
- `src/lib/heading-slugs.ts` and its test are
  `packages/web/src/lib/heading-slugs.ts` and its test. The copy has these
  changes:
  - `slugify` follows GitHub's rules, as github-slugger implements them. It
    keeps Unicode letters, marks and numbers, connector punctuation such as
    underscores, hyphens and spaces, and it turns each space into its own
    hyphen, where md-redline's kept only ASCII word characters and collapsed
    runs of whitespace.
  - The doc comment on `slugify` describes those rules.
  - The test drops the expectations that collapsed whitespace and treated tabs
    and newlines as spaces. It adds cases for a character between two spaces,
    for non-ASCII letters, and for a tab or newline inside the text.
- `src/lib/mermaid-renderer.ts` is `packages/web/src/lib/mermaid-renderer.ts`.
  The copy has these changes:
  - It maps only the light and dark themes to Mermaid themes.
  - It rewrites the comment above the theme map to describe the page's themes.
  - It turns on `suppressErrorRendering`, so a diagram that can't be drawn
    leaves no error graphic on the page.
- `src/hooks/useMermaidRenderer.ts` is
  `packages/web/src/hooks/useMermaidRenderer.ts`. The copy has these changes:
  - It turns off one React hooks lint rule for the file, which md-redline's
    lint configuration allows.
  - It exports `MERMAID_RENDER_DEBOUNCE_MS`, so a test can wait that long on a
    fake clock.
- `src/components/TableOfContents.tsx` is
  `packages/web/src/components/TableOfContents.tsx`. The copy has these
  changes:
  - It defines the `TocHeading` type itself.
  - It uses doc-review's colors, sizes and indents.
  - It wraps the list in a `nav` element named "Outline", and it marks the
    heading in view with `aria-current`.
  - It gives each heading's button `type="button"`.
  - It drops md-redline's own scroll container, so the outline scrolls with the
    side panel that holds it.
  - Its empty state no longer grows to fill the panel, and it gets padding of
    its own.
- `normalizeHostname` and the Host, `Sec-Fetch-Site` and JSON body checks in
  `server/index.ts` are `packages/server/src/checks.ts`. The copy has these
  changes:
  - Each check is a Hono middleware of its own, and each error answer is a
    Problem Details body.
  - The Host check takes its extra host names from its caller, not from an
    environment variable, and it expects the caller to normalize them with
    `normalizeHostname` first.
  - The JSON body check covers `PATCH` and `DELETE` as well as `POST` and
    `PUT`, and it compares the media type exactly.
  - The comments shrink to what these checks need.

### Licence

```
MIT License

Copyright (c) 2026 Dennis Ju

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
