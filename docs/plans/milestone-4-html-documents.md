# Milestone 4: HTML documents

This plan builds milestone 4 of [the doc-review-server design](../design.md). It has no ticket.
Milestone 4 adds HTML as a second kind of document, for documents that only people read, such as
summaries, overviews and presentations. It comes before milestone 3, which lets colleagues in
`(confirmed with user)`.

The design owns the behavior. This plan decides how to build it, in which order, and how to test
it. Where the two seem to differ, the design holds, and the plan needs fixing.

## Background

### Goals

At the end of milestone 4, the author can review HTML documents on their own server:

- `doc-review publish` accepts an HTML file, and the page renders it with its own CSS, inside the
  card that holds the document, as the design's [HTML documents](../design.md#html-documents)
  describes.
- `publish` refuses an HTML file that breaks the
  [review standard](../design.md#the-review-standard), and prints each break with its line
  `(confirmed with user)`.
- `publish` uploads the local images `(confirmed with user)` that a markdown or HTML document names,
  and the page shows them, as the design's [Pictures](../design.md#pictures) describes.
- A reviewer can comment on a whole picture `(confirmed with user)`, and the diff shows a picture
  whose image changed, as the design's [Comments on pictures](../design.md#comments-on-pictures)
  describes.
- A `pre` element with the class `mermaid` draws as a diagram, and comments on it work as on a
  markdown diagram.
- The skill carries the review standard in a reference file, and it tells the agent to send a hint
  for a picture comment.

These goals cover the parts that the design's [milestone list](../design.md#milestones) gives
milestone 4.

### Sources

- The design change for this milestone is commit `48decdf`, "Design HTML documents for reviews
  that only people read", together with the design changes committed with this plan. Those cover
  references to ids, a document's own `data-*` attributes, `light-dark()` colors and the full list
  of ways to load an image under rule 7. They also cover the limit and the `id` on `data:` images
  under rules 7 and 8, and the identity of a `data:` image under
  [Comments on pictures](../design.md#comments-on-pictures).
- The author decided five things in conversation and in this plan's review on 2026-12-10 and
  2026-12-11. The design records
  each of them, and this plan marks each `(confirmed with user)` where it uses it:
  - `publish` refuses a document that breaks the standard, and it does not merely warn.
  - The tool uploads image files.
  - An HTML document may embed a `data:` image of at most 100 KB, with an `id` that names the
    picture. The store keeps such an image in every revision, so a larger image must be a file.
  - A comment covers a whole picture, and comments on a region of a picture wait for a later
    milestone.
  - Milestone 4 comes before milestone 3.
- Two real HTML reports shaped the standard and the CSS rules. One is the architecture deck for the
  common audit log in `common-audit-log`. The other is a handover report in `irisplus-ent`. Both
  load Google Fonts, define dark styles and use width media queries, and the deck carries a script
  that builds its navigation.
- A claude.ai artifact that the author shared on 2026-12-11, an overview of the common audit
  service, tested the design against a real artifact. It is one HTML file and one PNG, with no
  script. It showed three needs, and the design meets each of them:
  - Its SVG diagrams draw arrowheads through `marker-end="url(#am)"`, which must still find the
    marker after the sanitizer prefixes its id.
  - Its dark styles come from `color-scheme: light dark` and `light-dark()` colors, and from a
    `data-theme` attribute that claude.ai sets on the root element.
  - Its narrow layout labels table cells with `content: attr(data-l)`, so it needs its own `data-*`
    attributes.

### Non-goals

- Pages that need scripts are out of scope. The standard refuses them.
- Comments on a region of a picture wait for a later milestone `(confirmed with user)`.
- The page does not scale a slide that its CSS sizes to the window. A deck that sets a slide's
  height to `100vh` shows each slide as tall as the window.
- Nothing ships to other authors. Distribution waits on the design's
  [open question](../design.md#open-questions) about how authors get a server.
- Milestone 3's features stay out, such as colleagues, presence and `doc-review delete`.

### Anti-goals

- A document's script must never run in the review page. The standard refuses scripts, and the
  sanitizer drops them as a second line of defense.
- A document's CSS must never change the page outside the document element, which the terms
  below define.
- The tool must never upload a file from outside the document's repository, or a file that holds
  no image, whatever path the document names.
- Nobody may fetch an image unless they can read a review whose revision names it.
- Markdown rendering must not change. The text-parity test must still match every markdown
  document in the corpus.

### Terms

The design's [Terms](../design.md#terms) apply, and so do its words *format*, *review standard* and
*picture*. This plan adds these:

- The *HTML plugin* is the format plugin for HTML documents, which this plan adds under
  `packages/core/src/html/`.
- A *break* is one place where a document breaks a rule of the review standard. It has a line and
  the number of the rule it breaks.
- The *card* is the part of the review page that holds the document in view, with a header that
  names the document, as the design's [What a reviewer sees](../design.md#what-a-reviewer-sees)
  describes.
- The *document element* is the `article` inside the card that holds the document's own HTML, at
  `packages/web/src/components/DocumentView.tsx:228-233`. The card's header sits outside it.
- *Scoped CSS* is a document's CSS after the rewriting that the design's
  [Styles of an HTML document](../design.md#styles-of-an-html-document) describes, so that it
  applies only inside the document element.

## What exists today

- **Every document renders as markdown.** The server passes `markdownFormat` to anchoring at
  `packages/server/src/app.ts:171` and to `publish` at `app.ts:250`. The web client calls
  `markdownFormat.render` at `packages/web/src/lib/render-revision.ts:19`. Nothing stores or derives
  a format per document, and the store holds no HTML document today. On 2026-12-11 the author's
  store held 32 documents, none of them HTML.
- **The format interface has five members.** `FormatPlugin` at `packages/core/src/format.ts:112-133`
  has `name`, `normalize`, `render`, `sourceSpan` and `sourceLines`. `markdownFormat` at
  `packages/core/src/markdown/plugin.ts:33-39` is its only implementation. Nothing calls `name`,
  and anchoring calls the free functions in `packages/core/src/source-span.ts` in place of the last
  two members, at `packages/core/src/anchoring/anchor.ts:3`.
- **Quote readings bypass the interface.** `quoteReadings` at
  `packages/core/src/anchoring/readings.ts:18-27` renders a quote with the markdown pipeline
  directly. `findQuote` uses it for its formatting tier at
  `packages/core/src/anchoring/find-quote.ts:102`, which serves both an agent's hint and step 4 of
  re-anchoring.
- **The markdown pipeline is a rehype chain.** `buildProcessor` at
  `packages/core/src/markdown/pipeline.ts:492-523` parses, sanitizes with the schema at
  `pipeline.ts:66-100`, then writes `data-src-start` and `data-src-end` on blocks at
  `pipeline.ts:154-181`. The schema builds on rehype-sanitize's default schema, which prefixes ids
  with `user-content-` and leaves every reference to an id as written. The schema allows no
  `data-*` attribute except the four that `rewriteLocalUrls` writes on links, at
  `pipeline.ts:79-99`.
- **The rendered text skips the same hidden elements on both sides.** Core's list is
  `HIDDEN_TEXT_TAGS` at `packages/core/src/markdown/rendered-text.ts:10-19`. The browser's list is
  at `packages/web/src/lib/visible-text.ts:28-37`. Both name `style`, `script`, `noscript`,
  `template`, `title`, `desc`, `defs` and `metadata`.
- **Diagrams are `pre` elements holding `code.language-mermaid`.** Core finds them at
  `rendered-text.ts:127-134` and `packages/core/src/markdown/diff-units.ts:24-26`. The web client
  finds them with the same shape at `packages/web/src/components/DocumentView.tsx:129-131`. It
  takes their code from the markdown source with a regex, at
  `packages/web/src/hooks/useMermaidRenderer.ts:51-59`.
- **Diff units are top-level blocks.** `markdownDiffUnits` at `diff-units.ts:69-95` makes one unit
  per top-level element. `diffRevisions` at `packages/core/src/diff/revision-diff.ts:591-604` needs
  units in rendered order, and it ignores text between units. The web client renders a removed
  unit's source as a new markdown document at `render-revision.ts:40`.
- **Local links open only markdown documents.** `rewriteLocalUrls` marks a link as a document of
  the review only for a `.md` path, at `packages/core/src/markdown/rewriteLocalUrls.ts:276`. It
  leaves images as written.
- **The page inserts the HTML into an `article`.** `DocumentView` sets `innerHTML` at
  `DocumentView.tsx:122`, on the `article` with the classes `doc-prose prose` at
  `DocumentView.tsx:228-233`. The page's CSS styles the document through `.doc-prose` at
  `packages/web/src/index.css:177-198`. The **Display** settings set a `data-font` attribute on the
  root element at `packages/web/src/hooks/useDisplaySettings.ts:44-48`, and rules at
  `index.css:155-167` turn it into `--doc-font`. The text column of the card is at most 760 pixels
  wide, at `packages/web/src/App.tsx:975`, with the comment column beside it.
- **The browser sanitizer knows HTML only.** `sanitizeRenderedMarkdown` at
  `packages/web/src/lib/sanitize-html.ts:37-61` uses DOMPurify's HTML profile, so it drops inline
  SVG.
- **Comments start only from a selection.** `resolveSelection` at
  `packages/web/src/lib/selection-resolver.ts:94-145` returns nothing for a selection without text.
  A whole diagram gets an outline through `data-comment-ids` and the class
  `diagram-comment-highlight`, at `packages/web/src/lib/mermaid-highlights.ts:257-267`.
- **The store is at schema version 3, with no binary column.** `SCHEMA_VERSION` is 3 at
  `packages/server/src/store.ts:28`. Revisions keep their text in a `TEXT` column at
  `store.ts:56-66`. Migrations are SQL strings at `store.ts:124-137`, and `store.test.ts:47-76`
  tests them by undoing columns and reopening the store.
- **Publish takes only text.** `parsePublishRequest` at `app.ts:794-885` checks each file's
  `repository`, `path` and `content`, and ignores unknown keys. It checks no extension. A revision
  may hold 2 MB, at `packages/server/src/publish.ts:6`, and a request 32 MB, at `app.ts:46`.
- **The server sets no security headers.** No route sets a content security policy or
  `X-Content-Type-Options`. The JSON body check at `packages/server/src/checks.ts:122-146` requires
  `application/json` on every write.
- **The tool reads only the named files.** `readDocument` at `packages/cli/src/publish.ts:183-207`
  reads each file as UTF-8. `naming.ts:24-33` finds the repository root with `git rev-parse`. The
  tool imports only version helpers from core, and its bundle at `packages/cli/dist/doc-review.mjs`
  weighs 42 KB.
- **The tool and the skill say markdown.** The tool's help says "Publishes markdown documents" at
  `packages/cli/src/main.ts:16`. The skill says markdown at `skill/doc-review/SKILL.md:3`, `:6` and
  `:30`, and it describes only text hints, at `SKILL.md:133-137`.
- **The tests read markdown only.** `readDocuments` at `packages/core/test/documents.ts:47-60` reads
  `*.md` files. `scripts/build-corpus.mjs:83` collects only `*.md` files, and the parity test at
  `packages/web/test/text-parity.test.ts:52-61` renders with `markdownFormat`.

## Decisions

The list runs from the decision that shapes the most work to the one that shapes the least. The
author has not reviewed these yet.

1. **The HTML plugin is a second `FormatPlugin` in core, and one function picks the plugin.**
   `formatFor(path)` returns the HTML plugin for a path that ends in `.html` or `.htm`, ignoring
   case, and `markdownFormat` for any other path. The server, the web client, the tool and the
   tests call it wherever they use `markdownFormat` today. The plugin parses with
   `hast-util-from-html`, which uses parse5 and records source positions. It sanitizes with
   rehype-sanitize, and it reuses `rewriteLocalUrls`, which is a rehype plugin that works on any
   HTML tree.
2. **The format interface grows, and every format implements the additions.**
   - `readQuote(quote)` returns the readings of a quote. The markdown plugin wraps
     `quoteReadings`, and `findQuote` takes the reader as a parameter.
   - `RenderedRevision` gains `css`, the document's CSS as text, and `fonts`, the addresses of the
     Google Fonts stylesheets that the document links. Markdown gives an empty string and an
     empty list. The sanitizer drops every `link` element, as the design says, so the page loads
     the fonts from `fonts`.
   - `RenderedText` gains `pictures`, the document's pictures in source order, with each one's
     kind, identity, span and position in the rendered text.
   - `RenderContext` gains `imageUrl(path)`, which turns an image path as the document writes it
     into the address the page loads it from. A path that it gives no address keeps its `src`, and
     rendering without it leaves every image path as written.
   - `RenderedRevision` gains `images`, the image paths that name local files, as the document
     writes them. The tool uploads the files they name. Each plugin lists them from its tree after
     sanitizing, so the list holds only the images a reader sees.
3. **The HTML plugin writes Mermaid diagrams in markdown's shape.** It turns
   `<pre class="mermaid">code</pre>` into a `pre` holding `code.language-mermaid`. Core's diagram
   detection and the page's diagram code then work unchanged. The page takes each diagram's code
   from `rendered.diagrams` in place of the regex over markdown, which serves both formats.
4. **Core rewrites CSS with `css-tree`, and only the web client runs that rewrite.** The rewrite
   needs no DOM, so core can unit-test it, as `packages/core/tsconfig.json` requires of all core
   code. The server never runs it, because CSS never changes the rendered text. The page puts the
   scoped CSS in one `style` element just before the document element. The element stays outside
   the document element, because the page replaces that element's content on every repaint and
   counts its text for highlights and the diff.
5. **The document element restores the browser's default styles under the document's CSS.** The
   page's CSS resets elements globally through Tailwind's preflight, which sits in the `base`
   cascade layer. A rule in that same layer sets `all: revert-layer` on every element inside the
   document element, which undoes preflight there and keeps the document's presentation
   attributes, such as an SVG's `fill` or an image's `width`. A second rule with the same reset in
   the `utilities` layer keeps the page's utility classes from matching the document's own class
   names. The elements in place of `html` and `body` get `all: initial`, so they inherit no
   standard property from the page. Custom properties still inherit, because `all` does not cover
   them, so the rewrite gives the document's own custom properties names of their own, and a
   document never reads the page's. The document's scoped CSS sits outside any layer, so it wins over all of these. A rule in a later layer with `all: revert` was
   considered and dropped. On 2026-12-11, Chromium showed that `revert` also drops presentation
   attributes: an SVG's shapes lost their fill and size, and a table lost its `cellpadding`. The
   document
   element also gets `contain: layout paint`, so a fixed element stays inside it, and
   `overflow-x: auto`, so a document wider than the element scrolls sideways inside it. It also
   gets `isolation: isolate` and a container name for the rewritten width queries. For an HTML
   document, it takes the card's full width beside the comment column, because reports are laid
   out for wider pages than the 760 pixels of a markdown column.
6. **The review standard is one function in core, which the tool and the server both run.**
   `checkStandard(source)` returns the breaks of an HTML document. The tool runs it with the image
   files at hand, and the server runs it again on publish. The tool also runs the format plugins
   from phase 3, to find the images a document names. Together they pull parse5, the markdown
   pipeline and `css-tree` into the tool's bundle. On 2026-12-11, a minified build of core's parsers
   measured 0.42 MB, and `css-tree`'s own bundle adds 0.2 MB, against 42 KB for the tool today. The
   tool then uses about two thirds of the one megabyte that the design's
   [Distribution](../design.md#distribution) section asks it to stay well under. Those sizes
   assume a minified bundle, so the tool's bundle is minified. On 2026-12-11, after phase 3, it
   measured 478 KB minified and 963 KB unminified.
7. **The tool uploads every image a publish names, once per publish.** It sends one
   `POST /api/v1/images` per image before the publish, and the server keeps an image it already
   holds. The tool runs next to the server, so sending an unchanged image again costs only local
   bandwidth. Asking the server which images it lacks would add an endpoint the design does not
   have.
8. **The store keeps image content in a `BLOB` column.** One database file then holds the whole
   review, and deleting a review's rows can delete its images in the same transaction. Images on
   disk next to the database were considered and dropped, because a backup of the database alone
   would then miss them.
9. **Core's diff compares pictures.** `diffRevisions` takes each revision's pictures with their
   image's SHA-256, and it reports each picture whose image changed. A picture whose element no
   change touched still shows as changed when its file's content changed, because its image
   changed.

Four other ways were considered and dropped:

- Checking the CSS rules only on the server would keep `css-tree` out of the tool. The tool would
  then upload images before it learns of a CSS break, which the design rules out.
- An endpoint that checks a document before publishing would keep the tool small. The tool must
  still find the image paths a document names, which needs the same parsers, and the design has no
  such endpoint.
- Scoping CSS on the server would let the page skip the rewrite. The page needs the theme for
  `prefers-color-scheme`, and the theme lives only in the browser.
- A shadow root or a same-origin frame for the document's CSS. The design records why under
  [Styles of an HTML document](../design.md#styles-of-an-html-document).

## Assumptions

- **Tailwind's preflight sits in a cascade layer.** The page builds with Tailwind 4.3.5, which puts
  preflight in its `base` layer, at `node_modules/tailwindcss/index.css:535`. If a later Tailwind
  moved it out of a layer, the document element would need
  another way to restore the browser's defaults, and decision 5 would need revisiting.
- **Reviewers use a current Chromium, Firefox or Safari.** Container queries, cascade layers and
  `all: revert` all need a browser from 2023 or later. An older browser would lay the document out
  for the window's width.
- **Agents can write documents to the standard.** Both real reports break it today: the deck runs
  a script, and neither gives its inline SVGs an id. The skill's reference file tells agents the
  rules before they write. If refusals still come often, the reference file needs examples.
- **Google Fonts stays reachable from reviewers' browsers.** A blocked request falls back to the
  next font in the document's `font-family`, so the document still reads.
- **SQLite handles images of 10 MB in a `BLOB`.** `node:sqlite` takes a `Uint8Array` as a
  parameter. If large rows slowed the store, images would move to files, and decision 8 would need
  revisiting.

## Limitations and accepted risks

- **The tool's bundle grows about fifteen times.** It uses about two thirds of the design's budget
  of one megabyte, which leaves less room for later features. Loading the build
  of core's parsers took 40 ms against 20 ms for an empty Node process, so each command starts
  about 20 ms later. See decision 6.
- **Google learns who reads a document that loads its fonts.** The reviewer's browser fetches the
  fonts, so Google sees the reviewer's address. The standard allows it, because both real reports
  load their fonts that way. See the design's
  [review standard](../design.md#the-review-standard).
- **A deck sized to the window shows tall slides.** The page does not scale slides. See the
  non-goals.
- **Height and orientation media queries still test the window.** Only width queries become
  container queries, because the document element's width is what differs from the window. See
  [Styles](#styles-phase-2).
- **A comment can land on text that the CSS hides.** Re-anchoring can place it there, and the
  comment card then has no visible highlight beside it. A closed `details` element opens when the
  reviewer clicks the comment card, as the design describes.
- **Images stay in the store until milestone 3's delete.** A closed review keeps its images, as it
  keeps its revisions.

## Open questions

None.

## Proposed solution

Milestone 4 changes every package, and each change follows one of the design's sections:

- **Core** gains the HTML plugin, `formatFor`, the CSS rewrite, the standard check and picture
  anchoring. The diff learns to compare pictures.
- **The server** picks the plugin per document, checks the standard on publish, stores and serves
  images, and stores picture anchors.
- **The tool** checks the standard, uploads images, sends picture hints and prints picture
  comments.
- **The web client** renders HTML documents in an isolated document element with their scoped CSS,
  loads images from the server, draws `pre.mermaid` diagrams, offers comments on pictures, and
  paints changed pictures in a diff.
- **The skill** carries the standard in a reference file and describes picture hints.

The sections below give the details. The phases at the end say what lands when.

## Details

### Rendering (phase 1)

The HTML plugin renders a revision in these steps:

1. Parse the source with `hast-util-from-html`, as a whole document, with positions.
2. Collect the text of every `style` element into `css`, in source order, and remove those
   elements. Collect the address of each `link` element that loads a stylesheet from
   `fonts.googleapis.com` into `fonts`.
3. Replace the `html` and `body` elements with two `div` elements that carry their attributes and
   a class each, so the scoped CSS can match them. Drop the rest of `head`.
4. Turn each `pre.mermaid` into a `pre` holding `code.language-mermaid`, as decision 3 says.
5. Run `rewriteLocalUrls`, which marks links to documents of the review. Phase 1 widens its check
   at `rewriteLocalUrls.ts:276` from `.md` to `.md`, `.html` and `.htm`. It leaves images as
   written, and a step after sanitizing gives them their addresses, as
   [Images](#images-phase-3) describes.
6. Sanitize with the HTML schema. It starts from the markdown schema and adds `class` and `style` on
   every element and the SVG elements and attributes. It also allows every `data-*` attribute except
   the reserved ones described below. It drops every element and attribute that the standard
   refuses, and every `link` element. Under rule 7 those include `picture`, `source`, the SVG
   `image` and `feImage` elements, and the `href` of a `use` element that names anything but an id
   in the document. It removes every `url()` in a `style` attribute that is neither a `data:`
   address nor a reference to an id.
7. Rewrite every reference to an id so that it names the prefixed id. That covers `href="#…"` on
   `a` and `use` elements, and `url(#…)` in SVG attributes such as `marker-end`, `fill`,
   `clip-path` and `filter`, and in `style` attributes. A reference to an id that the document does
   not hold stays as written, so it still finds nothing.
8. Write `data-src-start` and `data-src-end` on each block that carries a position, after
   sanitizing, as the markdown pipeline does.
9. Build the rendered text from the text nodes of the body, skipping `HIDDEN_TEXT_TAGS`. A text
   node's characters trace to the source one by one. A character reference traces to the whole
   reference, which the markdown aligner at `packages/core/src/markdown/align.ts` already handles.
10. List the diagrams, the pictures and the diff units. A unit is an innermost block, as the
   design's [diff units](../design.md#diff-units-of-an-html-document) describe.

The *reserved* `data-*` attributes are those the review page uses anywhere, because the page's code
reads some of them from any element, as `packages/web/src/hooks/useSelection.ts:60-80` does with
`closest('[data-preserve-selection]')`. Core lists them in one constant. On 2026-12-11 the constant
holds every `data-src-*`, `data-diff-*`, `data-mdr-*` and `data-comment-*` attribute, and these
names:

- `data-selection-mark`, `data-active`, `data-thread-id` and `data-diagram-index`;
- `data-preserve-selection`, `data-card-editor` and `data-toc-panel`;
- `data-font` and `data-testid`.

A web test finds every `data-*` name in `packages/web/src` and fails when the constant does not
cover it, so a new attribute of the page cannot slip past it.

The web client renders HTML documents with a second DOMPurify configuration,
`sanitizeRenderedHtml`, beside `sanitizeRenderedMarkdown`. It adds the SVG profile and the `style`
attribute, and a hook drops the reserved `data-*` attributes. The parity test then runs each format
through its own configuration.

A removed unit of an HTML document renders inside copies of the start tags of the elements that
held it in the older revision. `diffRevisions` gives each removed run its source, and phase 1 adds
the chain of start tags around it, which the HTML plugin reads from its tree.

### Styles (phase 2)

The page renders an HTML document into the same document element as a markdown document. For an
HTML document, the element loses the classes `doc-prose prose`, so the page's typography stays out,
and it gets the class `html-document`. The page adds a `link` element to its `head` for each
address in `fonts`. The CSS rewrite in core, `scopeCss(css, options)`, takes the CSS and the page's
theme, and returns the scoped CSS:

- It prefixes every selector with the document element's selector. It maps `html` and `:root` to the
  element that replaced `html`, and `body` to the element that replaced `body`.
- It rewrites id selectors and `url(#…)` references to the prefixed ids that the sanitizer writes.
- It turns each width condition of a media query into the same condition of a container query on
  the document element.
- It keeps the rules under `prefers-color-scheme: dark` when the page's theme is dark, and drops
  them otherwise. It does the opposite for `prefers-color-scheme: light`.
- It replaces each `color-scheme` value that allows both light and dark, such as `light dark`, with
  the page's theme. The `light-dark()` colors then pick the theme's side.
- It drops the `user-select` and `pointer-events` properties, and every `url()` that is neither a
  `data:` address nor a reference to an id.
- It gives keyframes, cascade layers and the font families of `@font-face` rules names of its own,
  and renames the animations and the declarations of `font-family` and `font` that use them,
  because those names are global and would otherwise change the page's.
- It gives custom properties names of their own, in declarations and in `var()`, so the document
  and the page never share a name. The sanitizer does the same in `style` attributes.

The page sets `data-theme` on the element that replaced `html` to `light` or `dark`, as claude.ai
does for its artifacts, so a rule such as `:root[data-theme=dark]` matches. The page reruns
`scopeCss` when the theme changes, which costs one parse of the CSS. The page also
adds a CSS counter to each `section.slide` and shows its number in the margin, so the number never
enters the rendered text.

### Images (phase 3)

The tool and the server handle images in these steps:

1. The tool renders each document with its plugin and reads the image paths from `images`. Each
   plugin lists the `src` of every `img` element in its sanitized tree that names a local file. The
   tool resolves each one against the document's folder.
2. For each path, the tool resolves the file with `realpathSync` and refuses it unless it sits
   inside the repository root, or the document's folder outside a repository. Resolving first stops
   a symbolic link from leading outside.
3. The tool reads at most 10 MB and judges the type by its first bytes for PNG, JPEG, GIF and
   WebP. A file counts as SVG when its first element is `svg`, after an optional XML declaration,
   comments and a doctype. That check needs no XML parser. It is enough, because the page shows an
   SVG image only through an `img` element, which never runs the SVG's scripts.
4. The tool sends `POST /api/v1/images` with `{"type", "content"}`, the content in base64. The
   server decodes it, checks the size and the type the same way, and answers with the `sha256`.
5. The publish body carries `images`, a map from each path to its `sha256`, on each file.
6. The server stores the map in `revision_images`, and it returns it with the revision. It skips a
   file only when the file's text and its `images` map both match the latest revision, so a
   changed image alone makes a new revision. The design's publish rule says the same.
7. The page passes `imageUrl` to the plugin, which writes each mapped path's address into the
   image's `src`. It does so after sanitizing, so the sanitizer never sees the address. A removed
   block in a diff takes its addresses from the older revision's map.

A markdown document with an image the tool refuses still publishes. The tool prints a warning for
each such image and leaves it out of the map. An HTML document with such an image breaks rule 7 of
the standard. Until phase 4 adds the standard, the tool warns for it as for markdown.

### The review standard (phase 4)

`checkStandard(source)` parses the document and returns its breaks in source order. Each break has
a line, a rule number and a short reason, such as "`script` element: the document must run no
scripts". It checks rules 1 to 8 of the design's [review standard](../design.md#the-review-standard)
on the HTML. It parses each `style` element and `style` attribute with `css-tree` for rule 4, which
allows a `url()` that holds a `data:` address or a reference to an id. Rule 9 is the size limits,
which the tool and the server check where they check sizes today. The server answers a document over
2 MB with 413, as it does today.

Rule 7 needs the image files, so its check has two halves. `checkStandard` reports an `img` whose
`src` is remote, an `img` with a `srcset` attribute, and every other way to load an image that the
rule refuses. Those are a `picture` or `source` element, an SVG `image` or `feImage` element, and a
`use` element whose `href` names anything but an id in the document. It also reports a `data:` image
over 100 KB once decoded, with a reason that tells the agent to save the image as a file next to the
document `(confirmed with user)`. Rule 8 reports an inline `svg`, or an `img` that holds a `data:`
image, without an `id` that is unique in the document. The tool then reports each
local file that fails the steps under [Images](#images-phase-3). The server reports each local path
that the publish's `images` map does not name.

The tool prints every break of every file and exits with status 1 before it uploads anything. The
server answers a publish that breaks rules 1 to 8 with 400, and names each break in
`invalidParams` as `files[<i>].content` with the line and rule in the reason. A publish of several
files stores none of them when one breaks the standard.

### Picture comments (phase 5)

Each anchor of a picture comment records the picture's kind, identity, index and image. The server
places a new picture comment from the `pictureIndex` the page sends, and it reads the picture's
image from the revision's `images` map. A `data:` image's SHA-256 is the hash of its decoded bytes.
The identity follows the design `(confirmed with user)`. It is the `src` of an image file, and the
`id` of an inline SVG or of an HTML `img` that holds a `data:` image. A markdown `data:` image has
`data:` and its position among the document's `data:` images, such as `data:2`.

Core gains `reanchorPicture`, beside `reanchorDiagram` at `anchor.ts:287`. It follows the
steps under the design's [Comments on pictures](../design.md#comments-on-pictures). It sets the
status by comparing images, so a hint that names a picture with the same image places the comment.
`anchorLines` gives the lines of the picture's element.

The page shows a **Comment** button on a picture while the pointer rests on it. The button opens the
comment form with no quote. The highlight reuses the outline that a whole diagram gets today,
through `data-comment-ids` on the picture's element. A moved picture comment's comment card shows
the image the comment was made on, from that revision's `images` map.

The tool's `comments` command prints a picture comment's kind, identity and alt text where a text
comment prints its quote. Its hint parser at `packages/cli/src/publish.ts:141-174` accepts
`{"picture": "<identity>"}`, and so does the server's `parseHints` at `app.ts:758-784`.

### Data and migration

Two schema versions add the tables and columns that the design's
[data model](../design.md#data-model) lists:

- Phase 3 adds schema version 4. Its `images` table has `sha256` as its primary key, `media_type`,
  `size` and `content` as a `BLOB`. Its `revision_images` table has `revision_id`, which references
  `revisions` with `ON DELETE CASCADE`, and `path` and `sha256`, which references `images`. Its
  primary key is `revision_id` and `path`.
- Phase 5 adds schema version 5. It gives `anchors` the columns `picture_kind`,
  `picture_identity`, `picture_index` and `picture_image`, all empty for a text or diagram comment.
  The kind tells an image file's `src` from the `id` of an inline SVG or a `data:` image, which can
  hold the same text.

Each migration adds its tables and columns to an existing store, and its test follows
`store.test.ts:47-76`. Existing rows need no change. No existing review holds an HTML document, so
none of its anchors changes meaning when `.html` files start to render as HTML.

### API and messages

The design's [Pictures](../design.md#pictures) section lists the endpoint changes, and each joins
the design's HTTP API table in the phase that builds it. This plan settles their errors, following
`deps/rnd-workflow/docs/api-design.md`:

- `POST /api/v1/images` answers 401 without the agent token. It answers 400 with `content` or `type`
  named in `invalidParams` for content that is not base64 or not an image of that type. It answers
  413 for an image over 10 MB.
- `GET /api/v1/reviews/{id}/images/{sha256}` answers 404 for an image that does not exist and for
  one that no revision of the review names, with the same body for both. The image is
  account-scoped data, and the design's reader of the review is the only caller who may see it.
- `POST /api/v1/publish` answers 400 for each break, as [the standard](#the-review-standard-phase-4)
  describes. It answers 400 naming `files[<i>].images.<path>` for a `sha256` that names no stored
  image.
- Each comment event of a picture comment carries `picture` with `kind`, `identity` and `alt` when
  it has one, and no `quote`. The event format stays at version 1, because the field only adds to
  it.

The tool and the web client ship from the same commit as the server. Agents read the event lines
and the `comments` output, and the skill's update in phase 5 tells them about `picture`.

### Security

The change handles requests, files on the author's machine and documents that may be
confidential. These rules of `deps/rnd-workflow/docs/security.md` apply:

- **Server-side input validation.** The server runs `checkStandard` on every HTML document, checks
  every image's size and type, and checks that every hash a publish names exists. It trusts none of
  the tool's checks.
- **Secure by default.** An element or attribute that the sanitizer does not know is dropped. An
  image whose type the server cannot confirm is refused.
- **Do not reveal information.** The image endpoint gives the same 404 for an unknown image and for
  one outside the review, so a reader cannot learn which images other reviews hold.
- **Authenticate requests.** Only the agent token uploads images, as only it publishes today.

The image endpoint sends `X-Content-Type-Options: nosniff`, the stored media type, and
`Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`. An SVG image
opened at its own address then runs no script. It also sends
`Cache-Control: private, max-age=31536000, immutable`, because an address never changes its
content.

### Access control

Any reader of a review may fetch every image that a revision of the review names, as any reader may
read every revision today. Only the agent token may upload an image. The `local` provider lets only
the author read a review, so access widens only with milestone 3.

### Configuration

None. The limits of 2 MB per document and 10 MB per image are constants that the design sets, and
the milestone adds no option or environment variable.

### Observability

The request log at `app.ts:77-85` records every request with its status. Refused publishes and
image uploads therefore show in `server.log` with no new log line.

### Rollout and compatibility

The author runs the server and the tool from this repository, so they upgrade together with
`npm run build`. The server reads `packages/web/dist` on each request, at `app.ts:591-592`, so the
build alone brings the new web client. The server's own changes take effect when the server
restarts.
An older tool that publishes an HTML document with local images sends no `images` map, so the
server refuses the publish and names the images. The milestone therefore raises no minimum tool
version. An older tool also prints a picture comment's event as a comment without a quote, which
the skill's update covers.

### Cost

Each image costs its size in the store once, however many revisions name it. Each page load
fetches each image once, and browsers cache it after that. Rendering an HTML document costs about
what rendering a markdown document of the same size costs, because both build one tree.

## Phases

Each phase ends with every test passing and something the author can run. Phases 2 and 3 need
phase 1, because both work on what the HTML plugin renders.
Phases 4 and 5 need phase 3, because rule 7 and picture comments both need uploaded images.

1. **HTML rendering.** Phase 1 adds `formatFor`, the HTML plugin and `readQuote`, and makes the
   server, the web client and the tests pick the plugin by path. It adds `pre.mermaid` diagrams, the
   diagram code from the rendered text, links to `.html` documents, the HTML diff units and the
   removed units in their old elements. It also adds the rewritten references to ids and the
   document's own `data-*` attributes, so SVG arrowheads draw. The tool's help, `README.md` and the
   skill stop saying markdown only. At the end, an HTML document renders without its CSS, and
   comments, re-anchoring and the diff work on its text.
2. **Styles.** Phase 2 adds `css`, `scopeCss`, the isolated document element, the theme with
   `color-scheme` and `data-theme`, and the slide numbers. At the end, an HTML document looks as its
   author meant, and the page around it looks unchanged.
3. **Images.** Phase 3 adds schema version 4, the two image endpoints, the `images` map
   on publish and on the revision, the tool's upload and `imageUrl`. `README.md` describes the
   uploads. At the end, a markdown or HTML document shows its local images.
4. **The review standard.** Phase 4 adds `checkStandard`, the tool's refusal before any upload,
   the server's refusal, and the skill's reference file. At the end, `publish` refuses a document
   that breaks the standard and prints each break.
5. **Picture comments.** Phase 5 adds schema version 5 with the picture columns of `anchors`,
   `reanchorPicture`, the **Comment** button, picture hints, the `picture` field of events and
   `comments`, and the picture marks of the diff. The skill describes picture hints. At the end, a
   reviewer can comment on a picture and see a changed picture in the diff.

Each phase updates `docs/design.md` where the design says "from milestone 4" about what it built,
and adds its endpoints to the design's HTTP API table.

## Testing

`deps/rnd-workflow/docs/testing.md` sets the tiers, and the design's
[Testing](../design.md#testing) section lists the ones doc-review uses. Milestone 4 covers them as
follows:

- **Unit tests in core.** The HTML plugin's rendered text, source spans, diagrams, pictures and
  diff units. The rewritten references to ids, and the reserved `data-*` attributes that the
  sanitizer drops. `scopeCss`, with one case per rewrite under [Styles](#styles-phase-2).
  `checkStandard`, with one made-up document per rule and one that meets every rule. Rule 7 also
  gets a `data:` image just under and just over 100 KB.
  `reanchorPicture`, with a picture whose element, file name or image changed, and an HTML
  `data:` image whose content changed under the same `id`. The picture marks
  of `diffRevisions`.
- **Text parity.** Phase 1 extends `readDocuments` and `scripts/build-corpus.mjs` to `.html` files.
  The parity test then compares server and browser text on made-up HTML documents under
  `test-documents/` and on the corpus's HTML files. It also keeps every markdown case, which guards
  the anti-goal that markdown rendering does not change.
- **Anchoring corpus.** Made-up HTML pairs under `test-documents/pairs/` cover a moved section,
  repeated text and a changed diagram. Few HTML files in the corpus repositories have a history.
- **API tests.** The image endpoints with their errors and the 404 that hides other reviews'
  images, the publish refusal for each kind of break, the unknown `sha256`, and picture comments
  through create, hint and read.
- **Command-line tests.** The refusal before any upload, a file outside the repository, a symbolic
  link that leads outside, a file that is no image, a markdown document whose image the tool
  refuses, and the printed picture comment.
- **Web tests in jsdom.** The test that every `data-*` name the page uses is reserved. The
  **Comment** button on a picture, the comment card's thumbnail of a
  moved picture comment, and the choice of sanitizer by format.
- **End-to-end tests.** Playwright publishes a made-up HTML document modeled on the audit service
  artifact. It has an image, a `pre.mermaid` diagram, an inline SVG with arrowhead markers, fixed
  CSS, `light-dark()` colors and a table labeled with `attr(data-l)`. The test checks these:
  - The page's top bar keeps its computed styles.
  - A fixed element of the document stays inside the document element.
  - The SVG's arrowhead marker resolves to its element.
  - Text takes the dark side of its `light-dark()` color when the page's theme is dark.
  - A reviewer can comment on the image, on the diagram's label and on text.

These stay uncovered:

- The CSS of real reports beyond the two in the sources. The made-up documents cover each rewrite
  once, but real CSS combines them in ways no test predicts.
- Browsers other than Chromium.
- Google Fonts, which the tests never fetch.
- Real agents writing to the standard. Phase 4 ends with a manual run in which Claude Code writes a
  summary as HTML from the skill's reference file, and the author reviews it.
