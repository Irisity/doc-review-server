import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CliError } from './errors';

/**
 * The folder that holds the saved cursors, `~/.local/state/doc-review`.
 * `DOC_REVIEW_DATA_DIR` does not move it. Review ids carry 128 random bits,
 * so reviews on servers with different data directories never share a
 * cursor.
 */
export function stateDirPath(): string {
  return join(homedir(), '.local', 'state', 'doc-review');
}

/** A review id, as the server makes them, which is safe to use as a file name. */
const REVIEW_ID = /^r_[A-Za-z0-9]+$/;

function cursorPath(stateDir: string, reviewId: string): string {
  if (!REVIEW_ID.test(reviewId)) throw new CliError(`${reviewId} is not a review id.`);
  return join(stateDir, 'cursors', reviewId);
}

/**
 * The sequence number of the last event known to have reached the agent for
 * the review, or undefined when none is saved or the saved file is unreadable.
 */
export function readCursor(stateDir: string, reviewId: string): number | undefined {
  try {
    const text = readFileSync(cursorPath(stateDir, reviewId), 'utf8').trim();
    const seq = Number(text);
    return /^\d+$/.test(text) && Number.isSafeInteger(seq) ? seq : undefined;
  } catch (error) {
    if (error instanceof CliError) throw error;
    return undefined;
  }
}

/**
 * Save the cursor for the review. The file is replaced in one step, so a
 * crash never leaves half a number behind.
 */
export function saveCursor(stateDir: string, reviewId: string, seq: number): void {
  const path = cursorPath(stateDir, reviewId);
  mkdirSync(join(stateDir, 'cursors'), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${seq}\n`, { mode: 0o600 });
  renameSync(temporary, path);
}
