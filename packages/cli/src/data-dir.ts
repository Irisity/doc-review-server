import { chmodSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CliError } from './errors';

// packages/server/src/data-dir.ts resolves the same folder and writes the
// same files. The tool keeps its own copy, because it must not bundle any
// server code. Keep the two in step.

/** The data directory: `DOC_REVIEW_DATA_DIR`, or `~/.local/share/doc-review-server`. */
export function dataDirPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.DOC_REVIEW_DATA_DIR || join(homedir(), '.local', 'share', 'doc-review-server');
}

export interface ServerInfo {
  url: string;
  pid: number;
}

/** The server that `server.json` records, or null when none is recorded. */
export function readServerInfo(dataDir: string): ServerInfo | null {
  try {
    const info = JSON.parse(readFileSync(join(dataDir, 'server.json'), 'utf8')) as ServerInfo;
    return typeof info.url === 'string' && Number.isSafeInteger(info.pid) ? info : null;
  } catch {
    return null;
  }
}

/** The agent token that the server wrote at its first start. */
export function readAgentToken(dataDir: string): string {
  const file = join(dataDir, 'agent-token');
  try {
    return readFileSync(file, 'utf8').trim();
  } catch (error) {
    throw new CliError(
      `Could not read the agent token in ${file}: ${(error as Error).message}. The server writes it when it starts.`,
    );
  }
}

/**
 * Create the data directory when it is missing, readable only by this
 * operating system account. The tool needs it before it starts a server,
 * because the server's log goes there.
 */
export function prepareDataDir(dataDir: string): void {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  chmodSync(dataDir, 0o700);
}

export function serverLogPath(dataDir: string): string {
  return join(dataDir, 'server.log');
}
