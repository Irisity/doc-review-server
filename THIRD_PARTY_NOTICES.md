# Third-party notices

## md-redline

Some files in this repository are copied from
[md-redline](https://github.com/dejuknow/md-redline) at commit `250bd6a`. Each
copied file keeps md-redline's copyright and permission notice at its top, and
keeps it after any change. md-redline's licence follows the list of files.

This repository copies no new code from md-redline. Each copied file has an
entry in the list below that names every change the copy makes. A change to a
copied file adds what it changes to the file's entry. The change's own diff is
enough to write the entry and to review it, so neither needs md-redline's
source.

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
  - Its sanitize schema drops `data-comment-ids` from `mark` elements. The web
    client writes that attribute on the highlights it adds, so a document must
    not write its own.
  - After sanitizing, it lists the images whose `src` names a local file, and
    it gives each one the address that the `imageUrl` option maps.
    `renderMarkdownTree` returns that list as `images`, beside the tree and
    the HTML. `buildProcessor` takes `RenderOptions`, which gains
    `imageUrl`, in place of md-redline's narrower options type.
- `src/markdown/pipeline.test.ts` is
  `packages/core/src/markdown/pipeline.test.ts`. The copy has these changes:
  - It drops the tests for comment markers and for `keepLineBreaks`.
  - It reads the comment prefixes from `hidden-comment-prefixes.ts`.
  - It rewrites one code comment to describe doc-review's source mapping where
    md-redline's described comment anchoring.
  - Its link and image tests give the document's path from the repository's
    root, and they expect the link rewriter's changes listed below.
  - It adds a test that the pipeline strips a `data-comment-ids` attribute
    that the document writes itself.
- `src/lib/diff.ts` and its test are `packages/core/src/diff/line-diff.ts`
  and its test. The test imports `./line-diff`, and nothing else changes.
- `flexibleSearch` in `src/components/MarkdownViewer.tsx` is part of
  `packages/core/src/anchoring/find-quote.ts`. The copy has these changes:
  - It returns a `TextRange`.
  - A new function, `flexibleMatches`, calls it again after each match it
    returns. `flexibleMatches` collects every match of a quote's words with
    any whitespace between them.
  - md-redline's `findMatchRange` takes the first match or the one nearest an
    offset. `findQuote` takes every match from `flexibleMatches`, and it picks
    the one whose context fits best.
  - The rest of `find-quote.ts` is new code.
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
  - A link to any other file in the repository keeps its fragment and line,
    whatever the file's name, because a document such as `README` may lack the
    `.md` extension.
  - A query-only link, such as `?tab=2`, counts as a link to the document's own
    file. A link to the site's root gets `data-mdr-local-other` with the value
    `/`, so neither leaves the review.
  - It leaves images as written, and it drops md-redline's asset address.
  - It drops the conversion of Windows paths, and `posixResolve`, which
    `resolveInRepository` replaces.
  - A `file://` link with a host, such as a link to a network share, becomes
    the path `//host/path` and gets `data-mdr-local-other`, where md-redline
    treated it as external and kept its address.
  - A link to an HTML file, ending in `.html` or `.htm`, gets
    `data-mdr-local-md` as a link to a markdown file does, because the review
    page opens both as documents. The extension matches in any case.
  - Its tests follow those changes. They drop the tests of `posixResolve` and
    of document paths that hold backslashes, which the server refuses. They
    replace the test that left a query-only link and a site-root link as
    written with tests of the new handling. The test of a `file://` link with
    a host expects the network-share path, and a new test checks that such a
    link stays on the page.
- The tool list in `src/lib/settings.ts` is
  `packages/core/src/markdown/hidden-comment-prefixes.ts`. The copy keeps the
  table of tools, with each tool's id, label and comment prefixes. It drops the
  rest of the settings. The server and every browser read the same fixed list.
- `src/lib/visible-text.ts` and its test are
  `packages/web/src/lib/visible-text.ts` and its test. The copy exports
  `DIFF_REMOVED_ATTRIBUTE`, and it skips the text inside any element that
  carries that attribute. The page shows removed text of a diff in such
  elements, and that text is not part of the revision. The test adds a case
  for that removed text.
- `src/lib/sanitize-html.ts` and its test are
  `packages/web/src/lib/sanitize-html.ts` and its test. The test imports the
  pipeline from `@doc-review/core`. Its local-link test gives the document's
  path from the repository's root, and it adds a test that the sanitizer keeps
  the classes code highlighting adds. The sanitizer forbids `data-comment-ids`
  on every element, where md-redline's allowed it. The web client writes that
  attribute on the highlights it adds, so a document must not write its own.
  The test that md-redline's sanitizer keeps the attribute becomes a test that
  it strips it. The sanitizer also forbids `data-diff-change`,
  `data-diff-added` and `data-diff-removed`, which the web client writes on
  the marks of a diff, and a test checks that it strips them.
- `src/lib/heading-slugs.ts` and its test are
  `packages/web/src/lib/heading-slugs.ts` and its test. The copy has these
  changes:
  - `slugify` follows GitHub's rules, as github-slugger implements them. It
    keeps Unicode letters, marks and numbers, connector punctuation such as
    the underscore, and hyphens. It turns each space into its own hyphen,
    where md-redline's kept only ASCII word characters and collapsed runs of
    whitespace.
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
  - It drops `hasMermaidBlocks`, which nothing calls once `useMermaidRenderer`
    takes the list of diagrams.
- `src/hooks/useMermaidRenderer.ts` is
  `packages/web/src/hooks/useMermaidRenderer.ts`. The copy has these changes:
  - It turns off one React hooks lint rule for the file, which md-redline's
    lint configuration allows.
  - It exports `MERMAID_RENDER_DEBOUNCE_MS`, so a test can wait that long on a
    fake clock.
  - It takes the list of each diagram's code, from the server's rendered text,
    in place of the markdown text. It drops `extractMermaidSources` and the
    `hasMermaidBlocks` check, which only the markdown text needed.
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
  - Its empty state keeps its own height, where md-redline's grows to fill
    the panel, and it gets padding of its own.
- `src/lib/selection-resolver.ts` and its test are
  `packages/web/src/lib/selection-resolver.ts` and its test. The copy has
  these changes:
  - It defines `SelectionInfo` itself. The type drops the selection's `rect`
    and `html`, and the copy drops the call to `buildRangeHtml`, which
    md-redline's `copy-selection-html.ts` defines and which built that HTML.
  - It takes the context length from `CONTEXT_LENGTH` in `@doc-review/core`,
    where md-redline wrote 40. Its comments drop md-redline's references to
    the selection pill, the right-click menu and the clipboard.
  - A selection inside a Mermaid diagram takes the whole label that holds it,
    and a selection across several labels keeps its selected text. Its
    context comes from that diagram's own text, and `diagramIndex` gives
    the diagram's place in source order. md-redline ignores a selection
    shorter than two characters, and the copy keeps that minimum only
    outside diagrams.
  - It adds `textStartOf`, which measures a label's offset from its first
    visible text node, so the text of a diagram's style sheet doesn't count.
  - It returns no selection when the selection touches removed text of a
    diff, because a comment can only quote the revision on the page.
  - The test drops the `@vitest-environment jsdom` line, because every web
    test runs in jsdom. It drops the stub of `Range.getBoundingClientRect`,
    and it adds tests of selections in diagrams and beside removed text.
- `src/hooks/useSelection.ts` and its test are
  `packages/web/src/hooks/useSelection.ts` and its test. The copy has these
  changes:
  - It returns only the selection, `clearSelection` and `lockSelection`. It
    drops pending touch and pen selections, adopting a selection, unlocking
    without clearing, multi-click handling, blur handling and the routing of
    right-clicks in WebKit.
  - A middle-button release leaves the selection alone, where md-redline's
    cleared it. Only a primary-button release commits or clears a selection.
  - Escape leaves a locked selection alone, so a comment the reader has
    started survives it. md-redline's Escape cleared a locked selection too.
  - The test drops the `@vitest-environment jsdom` line and the cases for
    what the copy drops. It keeps the mouse and Escape cases, rewritten for
    the smaller hook.
- `wrapText`, `createWrapTextIndex` and their helpers in
  `src/components/MarkdownViewer.tsx` are `packages/web/src/lib/wrap-text.ts`.
  Its test takes `src/components/wrapTextIndex.test.ts` and the "wrapText
  return value" and "wrapText across inline code chips" tests from
  `src/components/MarkdownViewer.test.tsx`. The copy has these changes:
  - `wrapText` finds the quote with `findQuote` from `@doc-review/core`,
    which replaces md-redline's `findMatchRange`. It takes an `exclude` list
    of ranges that a match must not overlap.
  - It drops the search highlights and the separate pass for Mermaid labels.
  - The test renders with the pipeline from `@doc-review/core`, gives the
    document's path from the repository's root, and drops the
    `@vitest-environment jsdom` line. It adds tests of choosing between
    repeats by context and hint, and of `exclude`.
  - The test gives its two randomized tests a 20-second timeout, because they
    can take longer than 5 seconds when every test file runs at once.
- `src/lib/mermaid-highlights.ts` and its test are
  `packages/web/src/lib/mermaid-highlights.ts` and its test. The copy has
  these changes:
  - It keeps `getMermaidHighlightTheme`, `applyMermaidHighlightStyles` and
    `applyMermaidSvgTextHighlight` with its bounding-box helper. It drops the
    code that stabilizes a diagram's layout and sizing.
  - `getMermaidHighlightTheme` reads doc-review's custom properties, such as
    `--mark-bg` and `--mark-line`.
  - It adds `highlightWholeDiagram`, which marks a whole diagram when a
    comment's label isn't in it.
  - `applyMermaidSvgTextHighlight` marks its two rects with
    `data-mdr-highlight-part`. The added `setMermaidSvgTextHighlightActive`
    restyles a rect as active or not without drawing it again.
  - The test drops the `@vitest-environment jsdom` line and the tests of the
    dropped code. Its theme tests use doc-review's property names, and it adds
    a test of `highlightWholeDiagram`.
- `src/lib/margin-layout.ts` and its test are
  `packages/web/src/lib/margin-layout.ts` and its test. The copy drops
  `MAX_LIFT`, so the cards above the active card move up as far as the active
  card needs to sit at its anchor. Its doc comment describes that. The test
  drops its checks of the limit, and its test of the limit becomes a test that
  the cards above move further than 96 pixels.
- `src/lib/anchor-measure.ts` and its test are
  `packages/web/src/lib/anchor-measure.ts` and its test. The copy keeps only
  `measureAnchorTopsWithin` and rewrites its doc comment. The test drops the
  `@vitest-environment jsdom` line.
- `src/hooks/useMarginLayout.ts` is
  `packages/web/src/hooks/useMarginLayout.ts`. The copy has these changes:
  - It takes the page element and a list of card ids, where md-redline's took
    refs and comments. It drops the unused scroll ref, the `active` switch and
    `orphanIds`.
  - It measures the highlight of the selection being commented on as one more
    card, under `NEW_COMMENT_ID`. It takes a key that names that selection,
    and reports whether the measurement belongs to it.
  - Its measuring pass rereads every card's height along with the
    highlights' positions. A card that changed height in the render that
    opened the form then can't push the form away from its selection.
    md-redline's read a card's height only when the card registered and when
    its ResizeObserver reported it.
  - Its ResizeObserver rereads every card's height, where md-redline's reread
    only the cards in the observer's report.
  - It turns off one React hooks lint rule on the line where the measuring
    pass first stores what it read from the painted DOM.
  - Its comments describe doc-review's page.
- `src/components/CommentForm.tsx`, `src/components/CommentCard.tsx`,
  `src/components/ThreadCard.tsx` and `src/components/CommentsRail.tsx` are
  the files of the same names in `packages/web/src/components`. Each copy
  keeps the component's role and a few lines of md-redline's code, and the
  rest is new code for doc-review's comments:
  - `CommentForm` drops the selection pill, templates, drafts and quick
    comment. It adds the Send to agent checkbox, which typing `@agent` ticks,
    and the 10 KB limit. The checkbox also ticks when its default turns true
    while the form is open, unless the reader set it by hand. It keeps its
    unposted text in doc-review's own drafts, so the text survives a switch to
    another revision. Those drafts are new code in
    `packages/web/src/lib/drafts.ts`.
  - `CommentCard` drops md-redline's anchor repair, context menu, compact mode
    and resolve modes. It shows a comment's author, time and whether it went
    to the agent, and renders its text as text. It can cut its text to three
    lines, and it reports whether its edit form is open.
  - `ThreadCard` keeps the accessible name of md-redline's `ThreadCard`,
    "Comment by" the author "on" the quote. It takes the "Thread actions"
    group from md-redline's `CommentCard`. It shows the quote, the original
    quote when it differs, the anchor status, the replies, a reply form, and
    Resolve or Reopen. A card in the rail collapses while it isn't active, as
    *The comment cards* in `docs/design.md` describes.
  - `CommentsRail` keeps md-redline's anchored cards, which sit at the tops
    that `useMarginLayout` gives and stay hidden until measured. It drops the
    list density, bulk actions and the empty-gutter handling. It adds the
    new-comment form, which stays hidden until it sits beside its selection.
    The rail then focuses the form's field without scrolling, and scrolls only
    as far as it takes to show the whole form. It lets its thread cards
    collapse.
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
