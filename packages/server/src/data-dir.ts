import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// packages/cli/src/data-dir.ts resolves the same folder and reads the same
// files. Keep the two in step.

/** The data directory: `DOC_REVIEW_DATA_DIR`, or `~/.local/share/doc-review-server`. */
export function dataDirPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.DOC_REVIEW_DATA_DIR || join(homedir(), '.local', 'share', 'doc-review-server');
}

/** The address and process id of a running server, as `server.json` records them. */
export interface ServerInfo {
  url: string;
  pid: number;
}

export const DATABASE_FILE = 'doc-review.db';
export const AGENT_TOKEN_FILE = 'agent-token';
export const COOKIE_KEY_FILE = 'cookie-key';
export const SERVER_INFO_FILE = 'server.json';
export const SERVER_LOG_FILE = 'server.log';

/**
 * Create the data directory when it is missing, and make it readable only by
 * this operating system account.
 */
export function prepareDataDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
}

/**
 * Read a secret from `file`, or create the file with a new random secret when
 * it is missing. The server creates each secret once and reuses it, so a
 * restart signs nobody out.
 *
 * The file must be readable only by this operating system account. When it
 * isn't, the function throws, because another account may already have read
 * the secret.
 */
export function readOrCreateSecret(file: string): string {
  try {
    writeFileSync(file, `${randomBytes(32).toString('base64url')}\n`, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  if ((statSync(file).mode & 0o077) !== 0) {
    throw new Error(
      `${file} is readable by other accounts. Delete it so the server creates a new one, or run chmod 600 on it if no one else can have read it.`,
    );
  }
  const secret = readFileSync(file, 'utf8').trim();
  if (secret === '') {
    throw new Error(`${file} is empty. Delete it so the server creates a new one.`);
  }
  return secret;
}

/** Record the running server's address and process id, replacing any earlier record. */
export function writeServerInfo(dir: string, info: ServerInfo): void {
  const file = join(dir, SERVER_INFO_FILE);
  const temporary = `${file}.${info.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(info)}\n`, { mode: 0o600 });
  renameSync(temporary, file);
}

/** The recorded server, or null when no record exists or it can't be read. */
export function readServerInfo(dir: string): ServerInfo | null {
  try {
    const info = JSON.parse(readFileSync(join(dir, SERVER_INFO_FILE), 'utf8')) as ServerInfo;
    return typeof info.url === 'string' && Number.isSafeInteger(info.pid) ? info : null;
  } catch {
    return null;
  }
}

/**
 * Remove the server record, but only when it still names process `pid`.
 * Another server may have replaced the record since, and its record must stay.
 */
export function removeServerInfo(dir: string, pid: number): void {
  if (readServerInfo(dir)?.pid !== pid) return;
  try {
    unlinkSync(join(dir, SERVER_INFO_FILE));
  } catch {
    // Already gone.
  }
}
