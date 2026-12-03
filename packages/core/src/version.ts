/**
 * The version that the server and the `doc-review` tool share. Every release
 * builds both from one commit, so both carry this number.
 */
export const VERSION = '0.1.0';

/** The header in which the tool sends its own version. */
export const CLIENT_HEADER = 'Doc-Review-Client';

/**
 * The header in which the tool sends a random nonce to `GET /api/version`.
 * A server that holds the agent token answers with `tokenProof`, the HMAC of
 * the nonce under that token, so the tool can check the server before it
 * sends the token.
 */
export const NONCE_HEADER = 'Doc-Review-Nonce';

/** The longest nonce, in characters, that the server computes a proof for. */
export const MAX_NONCE_LENGTH = 256;

/**
 * What an author does when the server no longer supports the tool's version.
 * This text holds until the tool is distributed.
 */
export const UPDATE_INSTRUCTION =
  'Update the tool: run git pull and then npm run build in your doc-review-server clone.';

/**
 * Compare two versions of the form `major.minor.patch`. Returns a negative
 * number when `a` is older than `b`, zero when they are equal, and a positive
 * number when `a` is newer.
 *
 * Both versions must pass `isVersion`. A pre-release or build suffix is not
 * supported, and the function does not check for one.
 */
export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const difference = left[i] - right[i];
    if (difference !== 0) return difference;
  }
  return 0;
}

/** Whether `value` is a version of the form `major.minor.patch`. */
export function isVersion(value: string): boolean {
  return /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(value);
}
