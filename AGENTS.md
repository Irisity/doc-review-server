# Agent Instructions

## Shared guides and skills
Most guides this file names live in `deps/rnd-workflow`, a git submodule that holds the guides,
skills and agents every Irisity R&D repository shares. A new clone or worktree leaves that folder
empty. In Claude Code, a SessionStart hook fetches it and links its skills and agents, so run the
commands below only when `deps/rnd-workflow` is empty. In Codex and Copilot, run them from the repository
root at the start of every session.

```
git submodule update --init --remote --checkout deps/rnd-workflow
git update-index --skip-worktree deps/rnd-workflow
deps/rnd-workflow/scripts/link-into-consumer.sh
```

The second command keeps the moved submodule pointer out of `git status` and out of your commits.
When `git status` lists `deps/rnd-workflow` as modified, run it again, and never commit that
change. The third links the shared skills into `.claude/` and `.agents/`, and the shared agents
into `.claude/`. If the first command fails and the folder stays empty, say so before you continue
without the guides.

## Reading referenced docs
When a section points you to a doc for the task you are about to do, read it before you act.

## Repository structure
- `docs/design.md` is the design of doc-review-server. It owns the behavior of the server, the
  web client, the `doc-review` tool and its skill.
- `.docs/plans/` holds the plan for each milestone, written when the milestone starts. A plan
  decides how to build what the design describes. When a plan and the design disagree, the design
  holds, and the plan gets fixed.

## Writing
Before writing a document, a plan, a commit message, a PR description, a code or review comment, a
log message or UI text, read and follow `deps/rnd-workflow/docs/writing.md`.

## Planning
Before writing or revising a plan document under `.docs/plans/`, read and follow
`deps/rnd-workflow/docs/planning.md`.

## Changing the design
When a change alters behavior that `docs/design.md` describes, update the design in the same
change. Code that contradicts the design is a bug in one of them, so say which before you change
either.

## REST API design
Before adding or changing any HTTP endpoint, read and follow `deps/rnd-workflow/docs/api-design.md`.

## Code
- Before editing code, read and follow `deps/rnd-workflow/docs/code-quality.md`.
- Before adding or changing tests, read and follow `deps/rnd-workflow/docs/testing.md`. For tests
  of the web client, also read and follow `deps/rnd-workflow/docs/frontend-testing.md`.
- Before writing code that handles requests, credentials, secrets or reviewer text that reaches
  the agent, read and follow `deps/rnd-workflow/docs/security.md` and the design's Security
  section.
- The code needs Node.js 22.13 or newer.
- Document every option and environment variable that the server or the tool reads in
  `README.md`, in the same change that adds or changes it.

## Code copied from md-redline
When you copy code from md-redline, take it from commit `250bd6a`, which is MIT-licensed. Keep
md-redline's copyright and permission notice at the top of each copied file, and list the file in
`THIRD_PARTY_NOTICES.md`, with each change the copy makes. Keep the notice when you change a
copied file, and update its entry in `THIRD_PARTY_NOTICES.md`.

## Test corpus
Tests that check anchoring and rendered text against real documents read them from
`~/doc-review-corpus`, outside the repository. `DOC_REVIEW_CORPUS` overrides that folder when it is
set. Those documents come from other Irisity repositories with their own access rules, so never
commit the corpus or any document from it. Commit made-up documents to cover a new case.

The repository's owner never runs the tests and relies on agents to run them, so you run the corpus tests whenever they are needed:
- Before you call any change to `packages/core` or `packages/web` done, run `npm test`, and check in its output that
  the corpus tests ran. A corpus test that skipped has "skipped: no corpus" in its name.
- When `DOC_REVIEW_CORPUS` is unset and `~/doc-review-corpus` is missing, rebuild it with
  `node scripts/build-corpus.mjs ~/doc-review-corpus ~/innovi/irisplus-ent ~/innovi/rnd-workflow ~/innovi/common-audit-log ~/innovi/go-common`.
- When `DOC_REVIEW_CORPUS` is set and names a missing folder, rebuild the corpus into that folder
  with the same command, giving that folder as the first argument.
- If you cannot rebuild it, say so, and do not call the change done.

## Branches, commits and pull requests
- This repository has no Jira project. Every commit and pull request uses the no-ticket form that
  `deps/rnd-workflow/docs/branching-strategy.md` describes, with a `(No ticket): ` prefix.
- Commit on `main`, and create no branches. One person works here and nothing is pushed yet, so
  this overrides the branching guide's rule against committing on `main`.
- Do not commit unless asked.
- Before writing a commit message or opening a PR, read and follow
  `deps/rnd-workflow/docs/branching-strategy.md`.
- Before reviewing a PR or addressing review feedback, read and follow
  `deps/rnd-workflow/docs/review-guidelines.md`.

## Permissions
Do freely: read files, search code, run tests.
Ask first: delete a test; change behavior that `docs/design.md` describes; change the HTTP API,
the event format or the tool's output, which agents and older tools depend on.
Never: push unless asked, or commit secrets.
