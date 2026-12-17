import { parseArgs } from 'node:util';
import { REQUEST_TIMEOUT_MS } from './client';
import { UsageError } from './errors';
import type { Context } from './main';
import { readTarget, reviewIdOf } from './review-target';
import { connectClient } from './server';

export const CLOSE_HELP = `Usage: doc-review close [--json] <review | file>

Closes the review. It stays readable, but takes no comments until a publish
to it reopens it. A running watch on the review prints review.closed and
exits. Closing a closed review changes nothing.

In place of the review's id, you can name one of its files. The command then
uses your newest review that holds the file, even when the checkout lacks it.

Options:
  --json  Print the server's answer as one JSON object.
`;

export async function closeCommand(args: string[], context: Context): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { json: { type: 'boolean' }, help: { type: 'boolean' } },
  });
  if (values.help) {
    context.out(CLOSE_HELP);
    return 0;
  }
  if (positionals.length !== 1) throw new UsageError('Name one review, or one of its files.');
  const target = readTarget(positionals[0], context.cwd);
  const { client } = await connectClient(context.connectOptions, context.err);
  const reviewId = await reviewIdOf(client, target);
  const answer = await client.post<{ id: string; state: string }>(
    `/api/v1/reviews/${encodeURIComponent(reviewId)}/close`,
    {},
    REQUEST_TIMEOUT_MS,
  );
  context.out(values.json ? `${JSON.stringify(answer)}\n` : `Closed review ${answer.id}.\n`);
  return 0;
}
