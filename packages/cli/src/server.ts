import { spawn } from 'node:child_process';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ApiClient, checkVersion, fetchVersion, type VersionInfo } from './client';
import { prepareDataDir, readAgentToken, readServerInfo, serverLogPath } from './data-dir';
import { CliError } from './errors';

/** A server that answered, and the log path when this command started it. */
export interface Connection {
  url: string;
  version: VersionInfo;
  /** Set when this command started the server, to the log the server writes. */
  startedLog?: string;
}

export interface ConnectOptions {
  dataDir: string;
  /** The port to start a server on when none answers. */
  port: number;
  /** The path of `bin/doc-review-server`. */
  serverLauncher: string;
  env: NodeJS.ProcessEnv;
  /** How long to wait for a started server to answer. */
  startTimeoutMs?: number;
}

/**
 * Connect to the server, check that it supports this tool's version, and
 * return a client that sends it the agent token.
 */
export async function connectClient(
  options: ConnectOptions,
  warn: (line: string) => void,
): Promise<{ client: ApiClient; connection: Connection }> {
  const connection = await connect(options);
  checkVersion(connection.version, warn);
  return { client: new ApiClient(connection.url, readAgentToken(options.dataDir)), connection };
}

/**
 * Find the server that `server.json` records, or start one when none answers
 * there.
 *
 * A started server runs detached, with the `local` provider, and writes its
 * log to `server.log` in the data directory. Two commands can start a server
 * at the same moment. The one that loses the port then finds the winner's
 * server through `server.json`, and uses it.
 */
export async function connect(options: ConnectOptions): Promise<Connection> {
  const running = await recordedServer(options.dataDir);
  if (running) return running.connection;

  prepareDataDir(options.dataDir);
  const log = serverLogPath(options.dataDir);
  const logFd = openSync(log, 'a', 0o600);
  let exited = false;
  let childPid: number | undefined;
  try {
    const child = spawn(
      process.execPath,
      [options.serverLauncher, '--port', String(options.port)],
      { detached: true, stdio: ['ignore', logFd, logFd], env: options.env },
    );
    childPid = child.pid;
    child.on('exit', () => {
      exited = true;
    });
    child.on('error', () => {
      exited = true;
    });
    child.unref();
  } finally {
    closeSync(logFd);
  }

  const deadline = Date.now() + (options.startTimeoutMs ?? 15_000);
  // After the started server exits, another command's server may still be
  // about to record itself, so keep looking a little longer.
  let exitDeadline = Infinity;
  while (Date.now() < Math.min(deadline, exitDeadline)) {
    const server = await recordedServer(options.dataDir);
    if (server) {
      // The launcher runs the server in the spawned process, so the server
      // records that process's id. Another pid means another command's server
      // won the port.
      return server.pid === childPid
        ? { ...server.connection, startedLog: log }
        : server.connection;
    }
    if (exited && exitDeadline === Infinity) exitDeadline = Date.now() + 2000;
    await new Promise((wait) => setTimeout(wait, 100));
  }
  throw new CliError(
    [
      `Could not start the doc-review server on port ${options.port}. The end of ${log} says:`,
      ...logTail(log).map((line) => `  ${line}`),
      `To fix it, free port ${options.port}, or start doc-review-server --port <n> yourself. This tool then finds that server through server.json in ${options.dataDir}.`,
    ].join('\n'),
  );
}

/**
 * The server that `server.json` records, with the process id it records, or
 * null when none is recorded or the process at that address cannot prove that
 * it holds the agent token. The tool sends the token only to a server that
 * has proved it. It throws when the token file exists but cannot be read.
 */
async function recordedServer(
  dataDir: string,
): Promise<{ connection: Connection; pid: number } | null> {
  const info = readServerInfo(dataDir);
  if (!info) return null;
  let token: string;
  try {
    token = readAgentToken(dataDir);
  } catch (error) {
    // A missing token file means no server can prove it holds the token, and the server started
    // next creates one. Any other failure to read it stops the command with readAgentToken's message.
    if (!existsSync(join(dataDir, 'agent-token'))) return null;
    throw error;
  }
  const nonce = randomBytes(32).toString('hex');
  const version = await fetchVersion(info.url, undefined, nonce);
  if (!version || !provesToken(version.tokenProof, token, nonce)) return null;
  return { connection: { url: info.url, version }, pid: info.pid };
}

/** Whether `proof` is the HMAC-SHA256 of `nonce` keyed with `token`. */
function provesToken(proof: string | undefined, token: string, nonce: string): boolean {
  if (typeof proof !== 'string') return false;
  const expected = Buffer.from(createHmac('sha256', token).update(nonce).digest('hex'));
  const actual = Buffer.from(proof);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** The last lines of the server's log. */
function logTail(log: string, lines = 20): string[] {
  try {
    return readFileSync(log, 'utf8').trimEnd().split('\n').slice(-lines);
  } catch {
    return ['(the log is empty)'];
  }
}
