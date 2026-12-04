# doc-review-server

doc-review-server lets an author review their own markdown documents in a browser, while their
Claude Code or Codex agent publishes each revision and answers the comments.
[The design](docs/design.md) describes how it works. The plan for the milestone in progress is
under `.docs/plans/`, a folder that `ls` hides because its name starts with a dot.

It has two programs:

- `doc-review-server` is the server. It keeps every review in a SQLite database, and it serves
  the web client, the page in the browser where you read each review.
- `doc-review` is the command-line tool that the agent runs. It publishes revisions to the server,
  lists the comments and answers them, and starts the server when none is running.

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

## Run

The examples below write `<clone>` for the folder of your clone of this repository. Publish a
document from inside the repository it belongs to:

```
<clone>/bin/doc-review publish docs/plan.md
```

The command prints the review's id and its link, which ends with the same id. When no server is
running, the command starts one in the background and prints the path of its log. Later
`doc-review` commands reuse that server.

Open the review link in a browser to read the review. The page opens the review's first document
at its latest revision. The left panel lists the review's documents and the outline of the one you
are reading, and the top bar lets you pick an older revision. **Display** in the top bar sets the
font and a light, dark or system theme, and the browser keeps your choice.

To comment, select text in the document, or a label in a diagram, and write the comment in the card
that opens beside it. **Send to agent** decides whether the agent receives it. Each thread shows
beside the text it was made on, where reviewers can reply, resolve it and reopen it. You can edit or
delete your own comment until someone replies after it. When a new revision moves a comment to
changed text, its card shows the text it was first made on. A comment whose text is gone is listed
under the document. The document list counts each document's open threads.

`doc-review publish` takes these options:

| Option | What it does |
| --- | --- |
| `--review <id>` | Publishes to this review. |
| `--new` | Starts a fresh review, even when one already holds the files. |
| `--note <text>` | Gives the new revisions a change note. |
| `--anchors <file>` | Reads re-anchoring hints from a JSON file, as described below. |
| `--json` | Prints the server's answer as one JSON object. When the command started a server, the object also holds `serverLog`, the path of that server's log. |
| `--help` | Prints the options of `publish`. |

Without `--review`, `publish` continues the newest review that holds any of the files. Publishing
to a closed review reopens it, with or without `--review`. It skips each file whose content has not
changed since its document's latest revision, ignoring differences in line endings.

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

These commands work with a review's comments:

| Command | What it does |
| --- | --- |
| `doc-review comments [--json] <review \| file>` | Lists every thread of the review, with its state, its comments and replies, the sequence number of each comment's latest event, and where its text sits: in the latest revision for an open thread, and in the revision it was resolved on for a resolved one. In place of the review's id, it takes one of the review's files, and then uses your newest review that holds the file. It prints each comment's text on indented lines that start with `\| `, marked as reviewer text. |
| `doc-review reply --seq <seq> [--json] <comment>` | Replies in the comment's thread, with the text it reads from standard input. `--seq` gives the sequence number of the latest event about that comment that the agent read, such as the one `comments` prints. |
| `doc-review resolve [--json] <comment>` | Resolves the comment's thread. |

With `--json`, each command prints one JSON object. Each command's `--help` lists its options.

`doc-review --version` prints the tool's version, and `doc-review --help` lists its commands.

To start the server yourself, such as on another port, run:

```
<clone>/bin/doc-review-server [--provider local] [--port <n>]
<clone>/bin/doc-review-server stop
```

A server you start this way runs in the foreground and logs to the terminal. Stop it with
Ctrl+C, or with `doc-review-server stop` from another terminal. `stop` stops whichever server the
data directory records, including one that `doc-review` started.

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

- `doc-review.db` is the SQLite database with every review. To remove every review, stop the
  server and delete it.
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

The corpus tests check rendering and anchoring against real documents from other Irisity
repositories. Those
documents have their own access rules, so the corpus lives outside this repository, in
`~/doc-review-corpus`. When `DOC_REVIEW_CORPUS` is set, the corpus lives in the folder it names
instead, so give that folder in place of `~/doc-review-corpus` in the commands below. Build it once. The script's first argument is the output folder, which
must be empty or missing. Each further argument is a local checkout of a git repository. The
corpus comes from these four:

```
node scripts/build-corpus.mjs ~/doc-review-corpus ~/innovi/irisplus-ent ~/innovi/rnd-workflow ~/innovi/common-audit-log ~/innovi/go-common
```

To rebuild the corpus after those repositories change, delete the folder and run the command
again. `npm test` runs the corpus tests whenever the corpus folder exists, and also when
`DOC_REVIEW_CORPUS` is set, in which case they fail if its folder is missing. Run them before you call a
change to `packages/core` or `packages/web` done. `AGENTS.md` tells agents to do that.
