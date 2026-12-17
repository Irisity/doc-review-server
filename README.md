# doc-review-server

doc-review-server lets an author review their own markdown and HTML documents in a browser, while
their Claude Code or Codex agent publishes each revision and answers the comments. A file whose name
ends in `.html` or `.htm` renders as HTML, and any other file renders as markdown.
[The design](docs/design.md) describes how it works. Each milestone's plan is under `docs/plans/`.

It has two programs:

- `doc-review-server` is the server. It keeps every review in a SQLite database, and it serves
  the web client, the page in the browser where you read each review.
- `doc-review` is the command-line tool that the agent runs. It publishes revisions to the server,
  watches the review, lists the comments and answers them, and starts the server when none is
  running.

A skill in `skill/doc-review/` teaches Claude Code and Codex the review workflow: publish, watch,
reply to each comment with the change the agent plans, and edit and publish only when you ask for
an update.

Only the people building doc-review-server use it today. They run both programs from a clone of
this repository.

## Requirements

- Linux or macOS. On Windows, run everything inside WSL, because both programs refuse to run on
  native Windows.
- Node.js 22.13 or newer.
- git, which `doc-review` uses to name documents.

## Build

```
npm install
npm run build
```

`npm run build` writes the bundles that the launchers in `bin/` run, and it builds the web client
into `packages/web/dist`, where the server finds it. Run it again after every pull.

To let your agents use doc-review, link the skill and the launchers once:

```
scripts/link-skill.sh
```

The script links `skill/doc-review/` into `~/.claude/skills/` and `~/.codex/skills/`, and the
launchers `bin/doc-review` and `bin/doc-review-server` into `~/.local/bin/`, which must be on your
`PATH`. Run it again after you move the clone. It replaces an earlier link of the same name, and
refuses to replace a file or folder that is not a link.

With the skill linked, ask your agent for a review of a document. It publishes the document,
prints the link, and starts watching.

## Run

The examples below run `doc-review` by name, as the links from `scripts/link-skill.sh` allow.
Without the links, run `<clone>/bin/doc-review`, where `<clone>` is the folder of your clone of
this repository. Publish a document from inside the repository it belongs to:

```
doc-review publish --title "Probe interval plan" docs/plan.md
```

The command prints the review's id and its link, whose path ends with the same id. When no server is
running, the command starts one in the background and prints the path of its log. Later
`doc-review` commands reuse that server.

Open the review link in a browser to read the review. The page opens the review's first document
at its latest revision. The left panel lists the review's documents and the outline of the one you
are reading. The header above the document lets you pick an older revision. **Display** in the top
bar sets a light, dark or system theme, and the font of a markdown document, and the browser keeps
your choice.

To comment, select text in the document, or a label in a diagram, and write the comment in the card
that opens beside it. **Send to agent** decides whether the agent receives it. Each thread shows
beside the text it was made on, where reviewers can reply, resolve it and reopen it. You can edit or
delete your own comment until someone replies after it. When a new revision moves a comment to
changed text, its card shows the text it was first made on. A comment whose text is gone is listed
under the document. The document list counts each document's open threads.

**Show changes** in the header above the document shows what changed between two revisions.
Changed words show in place, with removed words struck through. By default the diff starts at the
revision you last marked as reviewed. Click **Mark as reviewed** when you finish a revision of a
document, so your next diff starts there. The click also tells the agent. A banner says when newer
revisions arrive, and it never replaces the text you are reading. The document list marks each
document you have reviewed up to its latest revision, and shows "New" on one with revisions after
your last review.

The page updates as the review changes, such as when the agent replies. The top bar shows whether
the agent is watching the review, and since when. A thread that waits for the agent says whether
the agent has picked up its comment and is writing a reply. Click **Update the docs** to have the
agent make the changes it planned and publish them. The button stays off until one of the agent's
replies plans a change that it has not published yet, and it turns off again after a click until a
later reply plans another change. A request made while no agent watches waits, and the agent
picks it up the next time it watches or waits on the review. **Close review**, in the top bar's ⋯ menu, closes the
review. A closed review stays readable, but takes no comments until the agent publishes to it
again.

`doc-review publish` takes these options:

| Option | What it does |
| --- | --- |
| `--review <id>` | Publishes to this review. |
| `--new` | Starts a fresh review, even when one already holds the files. |
| `--title <text>` | Names a new review, or renames the review it publishes to. A new review without it takes the first file's name. |
| `--note <text>` | Gives the new revisions a change note. |
| `--anchors <file>` | Reads re-anchoring hints from a JSON file, as described below. |
| `--json` | Prints the server's answer as one JSON object. When the command started a server, the object also holds `serverLog`, the path of that server's log. |
| `--help` | Prints the options of `publish`. |

Without `--review`, `publish` continues the newest review that holds any of the files. Publishing
to a closed review reopens it, with or without `--review`. The link that a reopening publish prints
opens the diff of the first file that got a new revision, from the revision before it. `publish`
skips each file whose content and images have not changed since its document's latest revision,
ignoring differences in line endings.

`publish` also uploads the local images that each file names, in a markdown image or an HTML `img`
element. It resolves each image's path against the file's folder, as a link resolves. It uploads an
image only when these hold:

- The image file sits inside the document's repository, or inside the document's folder when the
  document is outside any git repository. A symbolic link counts where it leads.
- The file holds a PNG, JPEG, GIF, WebP or SVG image, judged by its content.
- The file holds at most 10 MB.

For any other image, `publish` prints a warning on standard error and still publishes the document,
and the page cannot load that image. The server keeps each image once in its database, and
serves it only to readers of a review whose revision names it.

Each new revision carries every open comment on its document to the text it was made on. When the
agent rewrote a comment's text, a hint file tells the server where the text went. The file holds
one JSON object, keyed by the id of each open thread whose quoted text changed. Each value is either `{"quote": "<new text>"}`, with the new text copied exactly from the
edited file, or `"removed"` when the text is gone:

```json
{
  "c_v6hq3ytw2mfz7ka4pxnd5jbs2u": { "quote": "probe runs every minute" },
  "c_2mfz7ka4pxnd5jbs2uv6hq3ytw": "removed"
}
```

The tool checks the file's shape before it publishes anything. The server refuses the whole publish
when an id names no thread of the review.

These commands watch a review and work with its comments:

| Command | What it does |
| --- | --- |
| `doc-review watch <review \| file>` | Keeps running and prints one JSON line per event the agent acts on, for Claude Code's Monitor tool. It first prints the work still outstanding, such as each comment sent to the agent that the agent has not answered. It reconnects when the server restarts, and exits after the review closes. |
| `doc-review wait [--after <seq>] [--timeout <seconds>] <review \| file>` | Prints the events the agent acts on after `--after`, one JSON line each, and exits. With no such event, it waits up to `--timeout` seconds, 600 by default, for the next one. Without `--after`, it starts from the saved cursor and first prints the outstanding work. Codex runs it in a loop. |
| `doc-review comments [--json] <review \| file>` | Lists every thread of the review, with its state, its comments and replies, the sequence number of each comment's latest event, and where its text sits: in the latest revision for an open thread, and in the revision it was resolved on for a resolved one. In place of the review's id, it takes one of the review's files, and then uses your newest review that holds the file. It prints each comment's text on indented lines that start with `\| `, marked as reviewer text. |
| `doc-review reply --seq <seq> [--planned-change] [--json] <comment>` | Replies in the comment's thread, with the text it reads from standard input. `--seq` gives the sequence number of the latest event about that comment that the agent read, such as the one `comments` prints. `--planned-change` marks a reply that plans a change for the next update, and turns on the author's **Update the docs** button. |
| `doc-review resolve [--json] <comment>` | Resolves the comment's thread. |
| `doc-review close [--json] <review \| file>` | Closes the review. A running `watch` then exits. |

Each command that takes a review also takes one of the review's files in its place, and then uses
your newest review that holds the file. The file need not exist in your checkout, so you can name a
review's file after a switch to a branch that lacks it. With `--json`, `comments`, `reply`, `resolve` and `close`
print one JSON object. Each command's `--help` lists its options.

`watch` and `wait` share a cursor for each review, the sequence number of the last event known to
have reached the agent. They save it in `~/.local/state/doc-review/cursors/`, one file per review,
which `DOC_REVIEW_DATA_DIR` does not move. `watch` saves it after each event it prints, and `wait`
saves the number that `--after` gives.

`doc-review --version` prints the tool's version, and `doc-review --help` lists its commands.

To start the server yourself, such as on another port, run:

```
doc-review-server [--provider local] [--port <n>]
doc-review-server stop
```

A server you start this way runs in the foreground and logs to the terminal. Stop it with
Ctrl+C, or with `doc-review-server stop` from another terminal. `stop` stops whichever server the
data directory records, including one that `doc-review` started. A running `watch` starts a
stopped server again, so tell the agent to stop watching first.

| Option | Default | What it does |
| --- | --- | --- |
| `--provider <name>` | `local` | Selects the sign-in provider. `local` is the only one, and it serves only you. |
| `--port <n>` | `6380` | Sets the port the server listens on. The server listens on `127.0.0.1` only. |
| `--version` | - | Prints the version and exits. |
| `--help` | - | Prints the usage and exits. |

## Environment variables

| Variable | Read by | Default | What it sets |
| --- | --- | --- | --- |
| `DOC_REVIEW_DATA_DIR` | both programs | `~/.local/share/doc-review-server` | The data directory. |
| `DOC_REVIEW_PORT` | `doc-review` | `6380` | The port of a server that the tool starts. When `server.json` names a server that answers and proves that it holds the agent token, the tool uses that server and ignores this port. |
| `DOC_REVIEW_CORPUS` | the tests | `~/doc-review-corpus` | The corpus folder. When the variable is set, the corpus tests read only that folder, and fail when it is missing. When it is unset, they read `~/doc-review-corpus`, and skip when that folder is missing. |

## Data directory

The server keeps its state in the data directory, which only your operating system account can
read. It holds these files:

- `doc-review.db` is the SQLite database with every review and the images its documents name. To
  remove every review, stop the server and delete it.
- `agent-token` is the token that `doc-review` sends, so the server can tell the agent's requests
  from a browser's.
- `cookie-key` is the key that will sign reviewer cookies once colleagues can join a review.
- `server.json` records the running server's address and process id.
- `server.log` is the log of a server that `doc-review` started.

To revoke the agent token, stop the server, delete `agent-token`, and start the server again. The
server then creates a new token. Once colleagues can join reviews, deleting `cookie-key` the same
way revokes every reviewer cookie.

## Develop

| Command | What it does |
| --- | --- |
| `npm test` | Runs every test except the end-to-end tests. The tests that start processes build the bundles first. |
| `npm run test:e2e` | Builds everything, then runs the end-to-end tests in `e2e/`, where Playwright drives browsers as reviewers and the tests play the agent through the tool. |
| `npm run lint` | Runs ESLint. |
| `npm run typecheck` | Type-checks every package. |
| `npm run format` | Formats every file with Prettier. |

Before the first `npm run test:e2e`, install Playwright's Chromium with `npx playwright install chromium`.

The tests never touch your own server or data directory. Each test that starts a process gives it a
temporary data directory and port, and each test that starts a server also gives it a temporary
home folder.

### Corpus tests

Part of `npm test` renders and anchors comments on a corpus of real documents from other Irisity
repositories. These corpus tests catch rendering and anchoring bugs that the committed test
documents miss. Those documents have their own access rules, so the corpus lives outside this
repository, in `~/doc-review-corpus`. When `DOC_REVIEW_CORPUS` is set, the corpus lives in the
folder it names instead, so give that folder in place of `~/doc-review-corpus` in the commands
below.

Build the corpus once. The script's first argument is the output folder, which must be empty or
missing. Each further argument is a local checkout of a git repository. The corpus comes from these
four:

```
node scripts/build-corpus.mjs ~/doc-review-corpus ~/innovi/irisplus-ent ~/innovi/rnd-workflow ~/innovi/common-audit-log ~/innovi/go-common
```

To rebuild the corpus, delete the folder and run the command again. Rebuild it after those
repositories change, and after `scripts/build-corpus.mjs` changes which files it collects. A corpus
that holds no `.html` files leaves HTML uncovered while its tests still pass, so rebuild a corpus
that has none. `npm test` runs the corpus tests whenever the corpus folder exists, and also when
`DOC_REVIEW_CORPUS` is set, in which case they fail if its folder is missing. Run them before you
call a change to `packages/core` or `packages/web` done. `AGENTS.md` tells agents to do that.
