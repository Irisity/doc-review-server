import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { AnchorHint } from '@doc-review/core';
import { PUBLISH_TIMEOUT_MS } from './client';
import { CliError, UsageError } from './errors';
import { nameDocument, type DocumentName } from './naming';
import type { Context } from './main';
import { connectClient } from './server';

export const PUBLISH_HELP = `Usage: doc-review publish [--review <id> | --new] [--title <text>] [--note <text>] [--anchors <file>] [--json] <file>...

Uploads the files as new revisions of their documents, and prints the review's
id and link. A file that matches its document's latest revision is skipped.

Without --review, publish continues the newest review that holds any of the
files, and reopens it if it is closed. Only when no review holds them does it
create one.

Options:
  --review <id>  Publish to this review.
  --new          Start a fresh review, even when one already holds the files.
  --title <text> The review's title, which says what the review is about. It
                 names a new review, and renames an existing one. A new review
                 without it takes the first file's name.
  --note <text>  A change note that the new revisions carry.
  --anchors <file>
                 A JSON file of re-anchoring hints, keyed by the id of each
                 open thread whose quoted text changed. Each value is either
                 {"quote": "<the new text>"}, copied exactly from the edited
                 file, or "removed" when the text is gone. For example:
                 {"c_v6hq3ytw2mfz7ka4pxnd5jbs2u": {"quote": "probe runs every minute"}}
  --json         Print the server's answer as one JSON object.
`;

interface PublishResponse {
  review: {
    id: string;
    title: string;
    state: string;
    url: string;
    created: boolean;
    reopened: boolean;
  };
  files: {
    repository: string;
    path: string;
    documentId: string;
    revision: number;
    skipped: boolean;
  }[];
}

export async function publishCommand(args: string[], context: Context): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      review: { type: 'string' },
      new: { type: 'boolean' },
      title: { type: 'string' },
      note: { type: 'string' },
      anchors: { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    context.out(PUBLISH_HELP);
    return 0;
  }
  if (positionals.length === 0) throw new UsageError('Name at least one file to publish.');
  if (values.review !== undefined && values.new) {
    throw new UsageError('Give either --review or --new, not both.');
  }
  if (values.title !== undefined && values.title.trim() === '') {
    throw new UsageError('--title needs a text that is not blank.');
  }
  if (values.note !== undefined && values.note.trim() === '') {
    throw new UsageError('--note needs a text that is not blank.');
  }

  const anchors = values.anchors === undefined ? undefined : readHints(context.cwd, values.anchors);
  const files = positionals.map((file) => readDocument(resolve(context.cwd, file), file));
  const seen = new Map<string, string>();
  for (const file of files) {
    const key = JSON.stringify([file.repository, file.path]);
    const earlier = seen.get(key);
    if (earlier !== undefined) {
      throw new UsageError(`${earlier} and ${file.argument} name the same document.`);
    }
    seen.set(key, file.argument);
  }

  const { client, connection } = await connectClient(context.connectOptions, context.err);
  const response = await client.post<PublishResponse>(
    '/api/v1/publish',
    {
      ...(values.review !== undefined && { review: values.review }),
      ...(values.new && { new: true }),
      ...(values.title !== undefined && { title: values.title }),
      ...(values.note !== undefined && { note: values.note }),
      ...(anchors !== undefined && { anchors }),
      files: files.map(({ repository, path, content }) => ({ repository, path, content })),
    },
    PUBLISH_TIMEOUT_MS,
  );

  if (values.json) {
    context.out(
      `${JSON.stringify({ ...response, ...(connection.startedLog && { serverLog: connection.startedLog }) })}\n`,
    );
    return 0;
  }
  const lines: string[] = [];
  if (connection.startedLog) {
    lines.push(
      `Started a doc-review server at ${connection.url}. Its log is at ${connection.startedLog}.`,
    );
  }
  const { review } = response;
  lines.push(`Review ${review.id}: ${review.url}`);
  if (review.created) lines.push('Created the review.');
  if (review.reopened) lines.push('Reopened the review, which was closed.');
  for (const file of response.files) {
    lines.push(
      file.skipped
        ? `Skipped ${file.path} in ${file.repository}, because it matches revision ${file.revision}.`
        : `Published ${file.path} in ${file.repository} as revision ${file.revision}.`,
    );
  }
  context.out(`${lines.join('\n')}\n`);
  return 0;
}

/**
 * Read the hint file that `--anchors` names, and check its shape, so a
 * mistake fails before anything is published. The server checks that each
 * id names a thread of the review.
 */
function readHints(cwd: string, argument: string): Record<string, AnchorHint> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(resolve(cwd, argument), 'utf8'));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    const reason =
      code === 'ENOENT'
        ? 'it does not exist'
        : error instanceof SyntaxError
          ? `it is not valid JSON: ${error.message}`
          : (error as Error).message;
    throw new CliError(`Could not read the hint file ${argument}, because ${reason}.`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new CliError(`The hint file ${argument} must hold one JSON object, keyed by thread id.`);
  }
  const problems: string[] = [];
  for (const [id, hint] of Object.entries(parsed)) {
    const valid =
      hint === 'removed' ||
      (typeof hint === 'object' &&
        hint !== null &&
        !Array.isArray(hint) &&
        Object.keys(hint).length === 1 &&
        typeof (hint as { quote?: unknown }).quote === 'string' &&
        (hint as { quote: string }).quote.trim() !== '');
    if (!valid) problems.push(`  ${id}: must be "removed" or {"quote": "<the new text>"}.`);
  }
  if (problems.length > 0) {
    throw new CliError([`The hint file ${argument} has invalid hints:`, ...problems].join('\n'));
  }
  return parsed as Record<string, AnchorHint>;
}

interface ReadDocument extends DocumentName {
  /** The file as the command line named it. */
  argument: string;
  content: string;
}

/** Read the file at `absolutePath` as UTF-8 text, and name its document. */
export function readDocument(absolutePath: string, argument: string): ReadDocument {
  let real: string;
  let bytes: Buffer;
  try {
    real = realpathSync(absolutePath);
    bytes = readFileSync(real);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    const reason =
      code === 'ENOENT'
        ? 'it does not exist'
        : code === 'EISDIR'
          ? 'it is a folder'
          : (error as Error).message;
    throw new CliError(`Could not read ${argument}, because ${reason}.`);
  }
  let content: string;
  try {
    // ignoreBOM keeps a byte order mark, so the server sees the file as it is.
    content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new CliError(`${argument} is not UTF-8 text.`);
  }
  return { ...nameDocument(real), argument, content };
}
