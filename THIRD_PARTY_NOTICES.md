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
    described marker anchoring.
- `src/markdown/pipeline.test.ts` is
  `packages/core/src/markdown/pipeline.test.ts`. The copy drops the tests for
  comment markers and for `keepLineBreaks`, and reads the comment prefixes
  from `hidden-comment-prefixes.ts`.
- `src/markdown/rewriteLocalUrls.ts` and its test are
  `packages/core/src/markdown/rewriteLocalUrls.ts` and its test, unchanged.
- The tool list in `src/lib/settings.ts` is
  `packages/core/src/markdown/hidden-comment-prefixes.ts`. The copy keeps only
  the list of HTML comment prefixes, and every reader gets the same list.
- `src/lib/visible-text.ts` and its test are
  `packages/web/src/lib/visible-text.ts` and its test, unchanged.
- `src/lib/sanitize-html.ts` and its test are
  `packages/web/src/lib/sanitize-html.ts` and its test. The test imports the
  pipeline from `@doc-review/core`.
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
