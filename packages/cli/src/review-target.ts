import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { REQUEST_TIMEOUT_MS, type ApiClient } from './client';
import { CliError } from './errors';
import { nameDocument, resolveLinks, type DocumentName } from './naming';

/**
 * Whether the command line's `target` names a review by its id, which starts
 * with "r_", rather than one of the review's files. A file that exists wins.
 */
function namesReviewId(target: string, cwd: string): boolean {
  return /^r_\w+$/.test(target) && !existsSync(resolve(cwd, target));
}

/**
 * Read what the command line's `target` names: a review id, or a file's
 * repository and path. Pass the result to `reviewIdOf`.
 *
 * The file need not exist, so a command can name a review's file that the
 * checkout does not hold, such as after a switch to another branch.
 */
export function readTarget(
  target: string,
  cwd: string,
): { reviewId: string } | { document: DocumentName; argument: string } {
  if (namesReviewId(target, cwd)) return { reviewId: target };
  const path = resolveLinks(resolve(cwd, target));
  if (existsSync(path) && statSync(path).isDirectory()) {
    throw new CliError(`${target} is a folder. Name one review, or one of its files.`);
  }
  const { repository, path: documentPath } = nameDocument(path);
  return { document: { repository, path: documentPath }, argument: target };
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
