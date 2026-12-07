# Milestone 2: single-user, local

This plan builds milestone 2 of [the doc-review-server design](../../docs/design.md). It has no
ticket. Milestone 2 is the first half of the first version: an author reviews their own markdown
documents in a browser while their Claude Code or Codex agent answers the comments. Colleagues,
presence and the `devtunnels` provider wait for milestone 3.

The design owns the behaviour. This plan decides how to build it, in which order, and how to test
it. Where the two seem to differ, the design holds, and the plan needs fixing.

## Background

### Goals

At the end of milestone 2, the author can replace md-redline for their own reviews:

- The author's agent publishes a document with `doc-review publish`, and prints a link.
- The author opens the link, reads the rendered document, selects text and comments on it.
- The agent answers each comment sent to it as it arrives, under Claude Code or Codex, while the
  author keeps using the agent in the terminal.
- The agent replies to each comment with the change it plans. It edits the files and publishes
  new revisions when the author clicks **Update the docs** or asks in the terminal.
- Comments follow their text into the new revision.
- In each document, the author sees a word-level diff since they last clicked **Mark as reviewed**
  on that document, or of its latest revision when they never clicked it.

These goals cover the parts that the design's milestone list gives milestone 2: the server with
the `local` provider and the store, the web client with comments, threads, resolving, checkpoints
and diffs, the event stream with agent status, the command-line tool with its agent token file,
and the skill.

### Non-goals

- Colleagues can't reach a review. The `devtunnels` provider, typed names, the private author link,
  presence and `doc-review delete` belong to milestone 3.
- Nothing ships to other authors. The design defers distribution until the question of a shared
  VM is settled. Until then, only the people building doc-review use it, and they run
  everything from a clone.
- Comments in md-redline don't move over. md-redline keeps them as markers inside the files, and
  the author finishes any open md-redline review in md-redline.
- Retiring md-redline, the `mdr-review` skill and the "Document review" rule in the author's
  personal instructions happens after the milestone, when the author decides to switch.

### Anti-goals

- The server must never read or write the author's repository. Only `publish` brings content in.
- A comment must never land on the wrong text. When in doubt, re-anchoring orphans it.
- Reviewer text must never reach the agent as instructions. The tool labels it as reviewer text.
- Nothing may open a browser tab on its own.

### Terms

The design's [Terms](../../docs/design.md#terms) apply: review, revision, author, reviewer, agent,
checkpoint, anchor and source span. This plan adds one term:

- The *core package* is the TypeScript code that both the server and the web client run: the
  markdown format plugin, rendered text, source mapping, anchoring and the word diff. It has no
  DOM and no Node-only imports, so the same code runs on both sides.

## What exists today

- **This repository** holds [the design](../../docs/design.md), this plan, an `AGENTS.md`, the
  `rnd-workflow` submodule and the code of phases 1 to 4. Phase 1 set up the four npm workspaces
  with linting, formatting and Vitest, and it filled `packages/core`. Phase 2 filled
  `packages/server`, `packages/cli` and `packages/web`. Phase 3 added comments and anchoring to all
  four, and the end-to-end tests in `e2e/`. Phase 4 added the agent loop to the server, the tool
  and the web client, and the skill in `skill/doc-review/`. [Phases](#phases) describes each
  phase. The repository has no remote.
- **md-redline** at commit `250bd6a` holds most of the code the design reuses. Its stack is React
  19, Vite 8, Hono 4, Tailwind 4, unified with remark and rehype, Mermaid 11 and DOMPurify, tested
  with Vitest 4 and Playwright. Its MIT licence allows copying with the notice. The reused files are
  large, and several mix the parts we keep with md-redline's in-file comment markers:

  | File | Lines | What we take |
  | --- | --- | --- |
  | `src/markdown/pipeline.ts` | 611 | The markdown pipeline, without comment markers |
  | `src/components/MarkdownViewer.tsx` | 1,837 | `findMatchRange`, `wrapText` and `createWrapTextIndex` |
  | `src/lib/mermaid-highlights.ts` | 1,086 | Label highlighting inside diagrams |
  | `src/components/CommentCard.tsx` | 1,086 | The comment card |
  | `src/components/CommentForm.tsx` | 837 | The comment form |
  | `src/hooks/useSelection.ts` | 516 | Selection capture |
  | `src/lib/diff.ts` | 258 | The line diff |
  | `server/index.ts` | 1,960 | The Host, `Sec-Fetch-Site` and JSON body checks |
  | `server/routes/review-sessions.ts` | 1,648 | The `/wait` long-poll pattern, as a reference |

  The design's [reuse table](../../docs/design.md#what-we-reuse-from-md-redline) lists the
  smaller files too.
- **Milestone 1's checks** ran on 2026-12-02, as the design's
  [check results](../../docs/design.md#check-results) record. A line printed under Monitor wakes
  an idle Claude Code session. Codex keeps a long command running while the model waits on it. The
  server and browser agree on rendered text for 839 documents. The fourth check, whether a
  colleague can open a tenant-only tunnel, is still open. It needs a colleague, and nothing in
  milestone 2 depends on it.
- **The scripts behind milestone 1's measurements** were one-off, and no repository keeps them. The
  design records their results. Phase 1 wrote its own text-parity test and corpus builder, because
  each script was under a hundred lines and checked md-redline's pipeline, not doc-review's.
- **The author's machine** runs Node.js 22.22.3. `node:sqlite` loads without a flag, and it prints
  an `ExperimentalWarning`. Claude Code reads skills from `~/.claude/skills/`, and Codex reads them
  from `~/.codex/skills/`. Both folders exist.

## Decisions

The list runs from the decision that shapes the most work to the one that shapes the least.

1. **Four workspaces in one npm repository.** The repository uses npm workspaces:
   - `packages/core`, the core package;
   - `packages/server`, the Hono server, the SQLite store and the event stream;
   - `packages/web`, the React client, which the server serves once built;
   - `packages/cli`, the `doc-review` tool, bundled by esbuild into one file.

   Phase 4 wrote the skill into `skill/doc-review/`. The design requires the server and the browser to
   compute the same rendered text and anchors, and one shared package is what guarantees that.
   Separate workspaces also keep server dependencies out of the tool's bundle, which must stay
   small and free of native modules. A single package, as md-redline uses, was considered and
   dropped, because nothing would then stop server code from leaking into the browser or the tool.
2. **The store uses Node's built-in `node:sqlite`.** It needs no native module, so a later
   `npm install` needs no compiler or prebuilt binary for each platform. The server suppresses that
   one `ExperimentalWarning` at startup. `better-sqlite3` was considered and dropped because it is
   a native module, which would make the later distribution harder for no gain at this scale.
3. **Copied code keeps md-redline's notice, and nothing tracks upstream.** Each copied file starts
   with md-redline's copyright and permission notice, and `THIRD_PARTY_NOTICES.md` holds it too, as
   the design requires. We remove the comment-marker code on the way in. The copies then diverge
   for good, because the design replaces the markers with a server-side store, so a git subtree or
   a fork would bring nothing but merge conflicts.
4. **The people building doc-review run it from the clone.** Phase 2 added `npm run build`, which builds every workspace,
   and two launcher scripts. `bin/doc-review` runs the built tool, and `bin/doc-review-server` runs
   the server. Phase 4 added `scripts/link-skill.sh`. It links `skill/doc-review/` into
   `~/.claude/skills/` and `~/.codex/skills/`, and it links both launchers into `~/.local/bin/`, so
   the skill and the author can run `doc-review` and `doc-review-server` by name. Both launchers
   are Node scripts. Node resolves the link to the script it runs, so a launcher run through
   `~/.local/bin/` still sees its own path in the clone, and finds the built code from there. This
   follows the design's rule that the people building doc-review run it from a clone until
   distribution is decided `(confirmed with user)`.
5. **The web client builds with Vite, and it styles with Tailwind** `(confirmed with user)`.
   md-redline uses the same pair, so the components copied from it keep their utility classes, and
   React needs no other build step. `npm run build` runs Vite after the bundles, and Vite writes the
   client to `packages/web/dist`, where the server finds it. Component tests use
   `@testing-library/react` under jsdom. A plain esbuild bundle was considered and dropped, because
   it would need its own handling of CSS, fonts and the split-off Mermaid chunks.
6. **The page layout, fonts and themes follow the mockup** `(confirmed with user)`.
   [The mockup](https://claude.ai/artifact/BNHMBUKxWELkqwy8Wdgugx) settles these choices, and the
   design's [What a reviewer sees](../../docs/design.md#what-a-reviewer-sees) records them:
   - Every action sits in a top bar of two rows. The first row holds what applies to the whole
     review, and the second row holds what applies to the document in view.
   - A left panel lists the review's documents, grouped by repository, above the outline. A review
     can hold up to ten documents, which a row of tabs could not fit.
   - **Update the docs** applies to the whole review, and **Close review** sits in a ⋯ menu.
   - The document's font is Source Serif 4 by default, with Inter and Manrope as choices. The theme
     is light, dark or the system's. Each browser keeps its choice in local storage.
   - The page bundles its fonts, so it makes no request to another host.

   md-redline's newest layout, with its **Finish** button at the bottom and a sans-serif font, was
   considered and dropped, because the author wants every action at the top and a serif font for
   reading.
7. **`publish` starts the server when none is running** `(confirmed with user)`. When no server
   answers at the address in the data directory, `publish` starts `bin/doc-review-server` detached
   and waits until it answers. Every other command of the tool does the same, so a `watch` whose
   server stopped brings it back. The tool starts the server on the port that `DOC_REVIEW_PORT`
   names, or on 6380. When that port is taken, the server exits with an error that names the port,
   and it never moves to another port, so printed links and open tabs keep working across
   restarts. The tool stops waiting for an answer when the server exits. Two commands can start a server at the
   same moment, so the tool first reads the address again, and uses the other command's server when
   one answers there. Otherwise it prints the end of `server.log` and two fixes: free the port, or
   start `doc-review-server --port <n>` by hand, and the address file then leads the tool to that
   server `(confirmed with user)`. A process that answers at the recorded address but can't prove
   it holds the agent token counts as no server, as the design's
   [Security](../../docs/design.md#security) section says. When that process holds the port, the
   start fails with the same error and the same two fixes, and the tool never sends it the token. The detached server writes its log to `server.log` in the data
   directory, and `publish` prints that path, so its output never disappears with the agent's
   session. The server records its process id next to its address, and `doc-review-server stop`
   stops it. A running `watch` can't tell a stop from a crash, so it starts the server again. The
   author therefore tells the agent to stop watching before stopping the server. Because `publish`
   starts the server, reviews start the way md-redline's do, with nothing for the author to run
   first. A user service that starts the server at login was considered and dropped for this
   milestone, because it needs the most setup and WSL runs systemd only when it is enabled.
8. **The test corpus stays out of git.** The anchoring and text-parity tests read their corpus from
   `~/doc-review-corpus`, or from the folder that `DOC_REVIEW_CORPUS` names when it is set. The
   author never runs the tests, so the agent that changes the code must find the corpus with no
   setup from the author `(confirmed with user)`. `scripts/build-corpus.mjs` builds it from local
   checkouts of the four repositories that the design's anchoring experiment used: `irisplus-ent`,
   `rnd-workflow`, `common-audit-log` and `go-common`. It takes the output folder and each
   checkout's path as arguments, and pairs consecutive committed versions of each markdown file. The
   corpus holds internal documents from repositories with their own access rules, so copying them
   into this repository's history would widen who can read them. A small committed set of made-up
   documents covers the same cases, such as lists, block quotes, tables, code blocks, frontmatter,
   Mermaid and Windows line endings. When `DOC_REVIEW_CORPUS` is unset and `~/doc-review-corpus` is
   missing, the corpus tests skip, and say so. When `DOC_REVIEW_CORPUS` names a missing folder, they
   fail.
9. **The browser loads Mermaid only for documents with a diagram.** `mermaid.min.js` weighs
   3.2 MB, or 0.87 MB gzipped. Most documents have no diagram, so the client imports Mermaid
   dynamically when the rendered document holds one.
10. **Code highlighting uses `rehype-highlight`, in the browser only.** It wraps code tokens in
   spans with classes and adds no text, which the design requires. Shiki was considered and
   dropped, because it carries a WebAssembly engine and writes inline styles, which the sanitizer
   would have to allow.
11. **The anchor hint file is JSON keyed by comment id.** Each value is either
   `{"quote": "<new text>"}` or the string `"removed"`. For a comment on a diagram, the quote is the
   label's new text. The design says only what a hint contains, and the format was left to this
   milestone `(confirmed with user)`. The tool's help text and the skill define it. The tool rejects
   an unknown comment id or a malformed file before it uploads anything.
12. **The version starts at 0.1.0.** The server and the tool share it, as the design's
   [Versioning](../../docs/design.md#versioning) requires. `GET /api/version` with the range of
   supported tool versions, the `Doc-Review-Client` header, the HTTP 426 response to an unsupported
   tool and the tool's stop with an upgrade instruction all exist from phase 2. The instruction
   tells the author to pull the clone and run `npm run build`. Every later phase
   then already has them, and every tool built from this milestone's code already knows how to stop once
   a later server drops its version. Milestone 2 cuts no release and keeps the version at 0.1.0.
   Its server and tool always come from the same clone, so they always match. The first release
   comes with distribution, which waits on the design's
   [open question](../../docs/design.md#open-questions).
13. **The server accepts an agent reply on a thread that a reviewer resolved while the agent wrote
   it** `(confirmed with user)`. The reviewer then sees the reply in the resolved thread. The skill
   tells the agent not to answer a thread resolved before it replied, so only the race between the
   two lets such a reply through. Two refusals were considered and dropped, and each would have
   added a 409 answer to `POST /api/v1/comments/{id}/replies`:
   - Refusing every agent reply on a resolved thread would also stop the author from having the
     agent answer one without reopening it first.
   - Refusing only a reply whose `seq` came before the resolve would add a race rule to the design.

## Assumptions

- **Node.js 22.13 or newer.** `node:sqlite` loads without a flag from 22.13. The author's machine
  has 22.22.3. If an author has only Node 20, the server and tool can't start, and `node:sqlite`
  would need replacing.
- **`node:sqlite` keeps its API.** Node calls it experimental. If a Node release changes the API,
  the store layer is the one place to adapt, because no other code touches SQLite directly.
- **Claude Code's Monitor keeps its limits.** The design relies on a watch lasting at most 30
  minutes and on lines waking an idle session. If Monitor changes, the skill's rule for restarting
  the watch changes with it.
- **Codex can wait on one `wait` call for its full 600 seconds.** The check covered 300 seconds, and the
  design assumes the rest `(confirmed with user)`. If it can't, a quiet Codex review costs more
  model steps, and the skill can pass a shorter `--timeout`.

## Limitations and accepted risks

- **Only the author can open a review.** The `local` provider serves the operating system user
  alone, so presence has nothing to show, and colleagues wait for milestone 3. The design's
  [milestones](../../docs/design.md#milestones) explain the split.
- **The corpus tests run only where the corpus exists.** A change that breaks anchoring on a real
  document passes on a machine without the corpus. The committed documents cover the known cases,
  and the agent runs the corpus tests before it calls a change to `packages/core` or
  `packages/web` done, as [Testing](#testing) says.
- **Codex gets less testing than Claude Code.** Claude Code is the main agent `(confirmed with
  user)`. The end-to-end tests play the agent with a script, and only a manual run covers a real
  Codex session.
- **A server that the tool started keeps running.** It runs until the author stops it with
  `doc-review-server stop` or logs out, after the agent's session has ended. Under WSL it may end
  sooner, because WSL can shut the Linux distribution down once no Windows terminal keeps it open.
  The tool's next command then starts a new server, as after a crash. A stop lasts only once
  no agent is watching, because a running `watch` starts the server again. A crash shows only in
  `server.log`, and the tool's next command starts a new server.
- **Only a mouse selection opens the comment form.** The selection code copied from md-redline
  acts on a mouse release, and on the keyboard it handles only Escape. A reader who selects text
  with the keyboard, such as with Shift and the arrow keys in caret browsing, can't start a
  comment.
- **A server restart closes every open watch.** `watch` reconnects with the same token and resumes
  from its cursor, as the design describes. Events written while `watch` reconnects wait in the
  store, so the only cost is the delay.

## Open questions

None.

## Proposed solution

The four workspaces and the skill split the design's parts as follows, once the milestone is done.
Phases 1 to 4 have built rendering, publishing, the web client's reading view, comments with
re-anchoring, and the agent loop with its event stream, agent status, `watch`, `wait`, `close`,
the cursors and the skill. Phase 5 builds the diffs, checkpoints and the banner for new revisions.

- **`packages/core`** holds the format plugin interface and the markdown plugin. The plugin wraps
  md-redline's pipeline, produces the rendered text with a source offset for each character, and
  splits a revision into diff units. The package also holds re-anchoring, steps 1 to 6 and the
  diagram rules, and the word diff. The server runs it under Node, and the web client bundles it.
- **`packages/server`** holds the HTTP API under `/api/v1/`, the SQLite store, the event log, the
  Server-Sent Events stream, agent status, the `local` provider, and the data directory with its
  token, cookie key and address files. It also serves the built web client.
- **`packages/web`** holds the React client: the rendered document, selection, comments and
  threads in a margin rail, the diff view with its two revision pickers and toggle, **Mark as
  reviewed**, the banner for new revisions, and the agent status line. Its layout follows
  decision 6.
- **`packages/cli`** holds `publish`, `watch`, `wait`, `comments`, `reply`, `resolve` and `close`.
  It finds the server and token through the data directory, and it saves cursors under
  `~/.local/state/doc-review/`.
- **`skill/doc-review/`** carries mdr-review's comment-handling rules, plus the design's nine skill
  rules and the hint file format.

## Details

### Data and migration

The store is new, so nothing migrates. The server creates the schema from the design's
[data model](../../docs/design.md#data-model) on first start and records its version in SQLite's
`user_version`. A later release that changes the schema adds a numbered migration that runs at
startup when `user_version` is lower. md-redline's data stays where it is: its comments live as
markers in the files, and its diff baselines live in the browser.

The server creates the data directory readable only by the author's operating system account. The
tool creates it the same way before it starts a server, because the server's log goes there. The
directory holds these files:

- `doc-review.db`, the SQLite store;
- `agent-token`, the agent token as one line of text, readable only by the author's account;
- `cookie-key`, the key that will sign cookies, readable only by the author's account;
- `server.json`, which the server writes at each start with its address and process id, such as
  `{"url": "http://127.0.0.1:6380", "pid": 4242}`, and removes when it stops cleanly;
- `server.log`, the log of a server that the tool started.

`doc-review-server stop` signals the recorded process only while a server still answers at the
recorded address. A `server.json` that a crash left behind therefore never stops an unrelated
process that reused the id.

### API and messages

The HTTP API, the event stream and the tool's output are new, and this repository holds both
producer and consumer of each. The design's [Event format](../../docs/design.md#event-format) and
[Versioning](../../docs/design.md#versioning) set their shape. No older tool exists yet, so no
compatibility test has anything to run against until the first release, as decision 12 says.

### Security

The design's [Security](../../docs/design.md#security) section applies in full. In this milestone
that means:

- the server binds to `127.0.0.1` only, and `--provider` accepts only `local`. The tests add a
  fake sign-in provider that the command line can't select. `packages/server` exports a function
  that builds the server from a provider, as md-redline's `createApp` does, and the command line
  maps each `--provider` name to a provider. The API tests build the server with the fake
  provider in their own process, and the end-to-end tests start it through a launcher script
  under their own folder;
- the token file and the cookie key are readable only by the author's operating system account. Only
  a request with the agent token can publish or post a reply as the agent, so the `local` provider
  tells the agent's replies from the author's own comments by the token. The key signs nothing until
  milestone 3 brings reviewer and owner cookies;
- the Host check runs on every request, the `Sec-Fetch-Site` check on API paths, and the JSON
  body check on every method that changes state;
- the server rejects a revision over 2 MB and a comment over 10 KB;
- rehype-sanitize and DOMPurify keep matching allowlists, and Mermaid runs in strict mode;
- neither sanitizer lets a document write its own `data-comment-ids`, so a document cannot fake a
  comment highlight;
- `watch` and `wait` print comment bodies only in the `reviewer_text` field, and `comments` labels
  every body as reviewer text, including comments that weren't sent to the agent.

A test covers each of these.

### Configuration

The server takes `--provider` with `local` as its only value, which is also the default, and
`--port`, which defaults to 6380. Both the server and the tool read `DOC_REVIEW_DATA_DIR`, which
defaults to `~/.local/share/doc-review-server/`. The tool reads `DOC_REVIEW_PORT`, which also
defaults to 6380, and passes it as `--port` to a server it starts. The tool uses the server that
`server.json` names whenever one answers there and proves that it holds the agent token, so
`DOC_REVIEW_PORT` matters only when the tool starts a server. The tests set both variables, the data directory to a temporary folder and the
port to a free one, so their servers never collide with the author's own. The tests also read
`DOC_REVIEW_CORPUS`, which overrides the corpus folder's default of `~/doc-review-corpus`.
The `README.md` that phase 2 added documents each of them, with the commands that
build and start everything. Phase 4 added `scripts/link-skill.sh`, which links the skill and both launchers.

### Observability

The server logs to standard output, or to `server.log` in the data directory when the tool
started it:

- at startup, its address, provider, data directory and version;
- one line per request with its method, path, status, time taken, and the `Doc-Review-Client`
  version when present;
- every error, with its stack.

It keeps no metrics, because one author on one machine doesn't need them. The tool prints a warning
when the server's version is newer than its own, and it stops with an upgrade instruction when the
server no longer supports its version.

### Cost

None worth measuring. Everything runs on the author's machine for one author.

## Phases

Each phase ends with every test passing and something the author can run. Each phase builds on
the one before it. Phase 5's banner for new revisions needs phase 4's event stream, so the two
can't swap.

1. **Rendering core.** Phase 1 is done. It set up the workspaces, linting, formatting and Vitest. It
   copied md-redline's pipeline into `packages/core` without comment markers, and it built the
   rendered text with source offsets, including the alignment for lists, block quotes and code
   blocks. It also added the conversion of every line ending to a plain newline. The browser-only
   code, `visible-text.ts` and the DOMPurify sanitizer, went into `packages/web`, because it needs a
   DOM. The text-parity test, the source-mapping test, `scripts/build-corpus.mjs` and the committed
   documents arrived with it. The corpus that `scripts/build-corpus.mjs` built from the four
   repositories holds 864 unique documents, more than the 839 of milestone 1's experiment, because
   the repositories have moved on. The parity test matched all 864, so removing the comment markers
   left the rendered text unchanged.
2. **Store, publish and reading.** Phase 2 is done. It built the server with the `local` provider,
   the schema, the events table, the data directory files and `doc-review-server stop`. It added
   `npm run build` and the launchers `bin/doc-review` and `bin/doc-review-server`, which `publish`
   uses to start the server. It added the version endpoint, the client header, the HTTP 426
   response with the tool's upgrade stop, the security checks and the size limit for revisions.
   The tool got `publish`, with document names from the repository and path, the unchanged-file
   skip, finding the review again, starting the server when none runs with the error for a taken
   port, `--new` and `--note`. The server and the tool stop on native Windows with an error that
   points to WSL, as the design's [Distribution](../../docs/design.md#distribution) section
   requires. The `README.md` arrived here.

   The web client opens a review's first document at its latest revision, and the page's address
   names the document and revision in view. It has the layout of decision 6, with the top bar and
   the document list and outline in the left panel. It also has the buttons that step between
   documents, the revision picker and the **Display** menu, as the design's
   [What a reviewer sees](../../docs/design.md#what-a-reviewer-sees) describes. It highlights code, and it loads Mermaid only when a
   document has a diagram. The text-parity test runs with highlighting on. Rendering takes the
   document's path, and md-redline's local-link rewriter resolves each link from the repository's
   root. A link to another document in the review opens that document, and every other local link
   explains that the review doesn't hold the file. The adapted rewriter leaves local images as
   written, where md-redline's points them at a route that reads files. The server never reads the
   author's repository, and local images wait for a later milestone. At the end of phase 2, the
   author can publish a document and read any revision in the browser.
3. **Comments and anchoring.** Phase 3 is done. It added selection capture, and the anchor the
   server stores with its own offset and source span. Comments got their 10 KB limit, replies, the
   **Send to agent** checkbox, editing and deleting until someone replies, resolving and reopening.
   The browser highlights each comment's text, and it lists a comment whose text is gone under the
   document. Comments on a Mermaid diagram's labels arrived too, with md-redline's label
   highlighting and the whole-diagram highlight that the design's
   [Comments on diagrams](../../docs/design.md#comments-on-diagrams) describes. Both sanitizers
   strip a `data-comment-ids` attribute that a document writes itself, so a document cannot fake a
   highlight. Re-anchoring runs on every publish, with hints from `--anchors`, the diagram rules and
   the orphan retry. The tool got `comments`, `reply` and `resolve`, and `comments` accepts one of
   the review's files in place of the review's id.

   The anchoring corpus test set the approximate-match threshold to 0.7. On the corpus of December
   2026 it re-anchored 18,943 comments on 686 pairs of versions, and put none on wrong text. It
   showed that steps 3 to 5 need the extra rules that the design's
   [Anchoring](../../docs/design.md#anchoring) section lists, such as searching only changed text
   when a change touched the comment's own lines. The end-to-end tests run with
   `npm run test:e2e`, which builds first, and they stay out of `npm test`. At the end of phase 3,
   comments follow their text through new revisions, and the agent can answer them by hand with
   the tool.
4. **The agent loop.** Phase 4 added the event stream with `Last-Event-ID` and keepalives, agent
   status, `watch` and `wait` with their cursor, `--after` and the replay of outstanding work, and
   `close`. `watch`, `wait` and `close` also accept a file in place of the review id. `publish` got
   `--title`, which names a new review and renames an existing one. Phase 4 also wrote the skill
   and the script that links it. The skill replies to each comment with its planned change,
   and it edits and publishes only when the author asks for an update. The web client got the
   **Update the docs** button in the top bar's first row, with its `publish.requested` event. It
   also got **Close review** in the ⋯ menu, the read-only state of a closed review, and the agent
   status line. At the end, the author reviews a real document with Claude Code watching, and runs one manual Codex
   review. The Claude Code review passes when it shows every one of these:
   - The agent publishes with a `--title` and starts watching.
   - It replies to each comment with its planned change, and edits no file.
   - On **Update the docs**, it publishes each changed document with change notes, and the
     comments follow their text. It then replies in each thread it changed, with the revision
     and what changed.
   - A comment sent during the update waits for the next update.
   - After a watch ends, the agent starts a new one, and it loses no event and repeats none.
   - Closing the review ends the watch.

   The Codex review passes when it shows publishing, one reply, one update, and the agent resuming
   after a `wait` times out. Codex gets the shorter check because Claude Code is the main agent, as
   [Limitations and accepted risks](#limitations-and-accepted-risks) says. Phase 4 is done when
   both reviews pass.

   Phase 4 is done. Its automated tests include an end-to-end test of the whole loop with a
   scripted agent. On 2026-12-04, the author ran the Claude Code review on this plan and the
   README, and the Codex review on `AGENTS.md`. Both reviews passed. The Claude Code review showed every condition above. It also
   led the skill to read a comment's full text when a Monitor notification cuts an event short,
   and to reply in each thread an update changed. The page also started calling the agent
   "Agent", because the agent acts under the author's account.
5. **Diffs and checkpoints.** Phase 5 adds the word-level diff in `packages/core`, and the diff
   view and its toggle in the web client. In the diff, the revision picker from phase 2 becomes the
   two pickers of "Compare [older] with [newer]", and the older side defaults to the reader's
   checkpoint. Phase 5 also adds checkpoints and **Mark as reviewed**, which only
   moves forward. It adds the banner that offers a new revision without replacing the text under the
   reader, and unsent comment drafts that survive switching to the new revision. Phase 4 writes
   the skill's rule for a reviewer who clicks **Mark as reviewed**, but the `revision.reviewed`
   event that the rule answers arrives in phase 5. Phase 5 therefore tests that `watch` and `wait`
   print the event, and it ends with a short Claude Code review. That review passes when the agent
   tells the author who finished which revision, how many threads are still open, and whether
   planned changes are waiting, and when it publishes nothing because of the click. At the end,
   milestone 2 is complete.

   Phase 5 is done. On 2026-12-07, the author ran the Claude Code review on `AGENTS.md`, and it
   passed. The agent told the author who finished which revision, how many threads were still open
   and whether planned changes waited, and it published nothing because of the click. The review
   also led to these changes:
   - The banner offers a second option, **Show only the new changes**.
   - The diff switch and **Mark as reviewed** keep their places in the top bar.
   - The page scrolls smoothly from one change to the next.
   - A thread that waits for the agent says whether the agent has picked up its comment.
   - **Update the docs** stays off until a reply plans a change, and a click turns it off again.
     The agent marks such a reply with `reply --planned-change`.
   - `watch` and `wait` skip a close that a later publish undid.

   The plans also moved to `docs/plans/`, and the page got a tab icon.

Two more ordering constraints hold. Source mapping in phase 1 comes before anchoring in phase 3. The
events table exists from phase 2, so every later change writes events from the start.

## Testing

The design's [Testing](../../docs/design.md#testing) section lists the tiers. Milestone 2 covers
them as follows. Each tier starts in the phase that builds what it tests: the API and command-line
tests in phase 2, and the end-to-end tests in phase 3. The end-to-end tests then grow with each
later phase, and phase 5 adds the diff to their run.

- **Carried-over tests.** md-redline's tests for the pipeline, selection, visible text,
  highlighting, margin layout and line diff come along with their code in phases 1 and 3, with the
  marker cases removed.
- **Text parity.** It runs from phase 1 on the committed documents, and on the corpus when
  present. The browser side runs in headless Chromium. Phase 2 turned code highlighting on in it.
- **Corpus runs.** The agent runs the corpus tests before it calls any change to `packages/core` or
  `packages/web` done, because they run only where the corpus exists. `AGENTS.md` holds the rule, and
  `README.md` says how to rebuild a missing corpus.
- **Anchoring corpus.** It runs in phase 3, and it fails on any comment placed on wrong text.
- **API tests.** They run against a server on a temporary data directory. A fake sign-in provider
  acts as several users. Resolving by others, and the rule that a comment can't be edited or
  deleted after a reply, therefore get tested before milestone 3 brings real colleagues.
- **Command-line tests.** They cover document naming, the unchanged-file skip, finding the review
  again, a file in place of a review id, starting the server, a taken port, the hint file, the
  cursor, `--after`, `reply --seq`, the replay, a `watch` that reconnects, which comments `watch`
  and `wait` print, the exact JSON lines and the stop for an unsupported version. They
  run the tool with `HOME` set to a temporary folder, because Node reads the home folder from
  `HOME`, so the cursors under `~/.local/state/doc-review/` land there and never in the author's
  own home folder. They also set `DOC_REVIEW_PORT` to a free port.
- **End-to-end tests.** Playwright drives two browsers as two reviewers, through the fake
  sign-in provider, while a script plays the agent through the tool. The tests run from
  publishing through comments, replies and a new revision. Phase 4 added the agent loop, from the
  first `watch` through **Update the docs** to the close, and phase 5 adds the diff.
- **Compatibility tests.** None yet. No earlier release of the tool exists.

These stay uncovered:

- Real agent sessions. No automated test runs Claude Code or Codex. Phase 4 ends with a manual
  review in each, and phase 5 with a short Claude Code review. Each phase lists the conditions its
  reviews must pass.
- Browsers other than Chromium.
- macOS. The tests run on Linux, and a macOS run waits for distribution to other authors.
- The corpus tests on any machine without the corpus.
