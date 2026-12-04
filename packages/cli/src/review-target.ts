import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { REQUEST_TIMEOUT_MS, type ApiClient } from './client';
import { CliError } from './errors';
import { readDocument } from './publish';

/**
 * Whether the command line's `target` names a review by its id, which starts
 * with "r_", rather than one of the review's files. A file that exists wins.
 */
function namesReviewId(target: string, cwd: string): boolean {
  return /^r_\w+$/.test(target) && !existsSync(resolve(cwd, target));
}

/**
 * Read what the command line's `target` names, before the command connects,
 * so a mistyped file name fails fast. Pass the result to `reviewIdOf`.
 */
export function readTarget(
  target: string,
  cwd: string,
): { reviewId: string } | { document: { repository: string; path: string }; argument: string } {
  if (namesReviewId(target, cwd)) return { reviewId: target };
  return { document: readDocument(resolve(cwd, target), target), argument: target };
}

/** The review id that a target names: the id itself, or the caller's newest review that holds the file. */
export async function reviewIdOf(
  client: ApiClient,
  target: ReturnType<typeof readTarget>,
): Promise<string> {
  if ('reviewId' in target) return target.reviewId;
  const { document, argument } = target;
  const query = new URLSearchParams({ repository: document.repository, path: document.path });
  const { reviews } = await client.get<{ reviews: { id: string }[] }>(
    `/api/v1/reviews?${query}`,
    REQUEST_TIMEOUT_MS,
  );
  if (reviews.length === 0) {
    throw new CliError(
      `No review of yours holds ${argument}, which is ${document.path} in ${document.repository}.`,
    );
  }
  return reviews[0].id;
}
