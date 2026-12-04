import {
  CLIENT_HEADER,
  compareVersions,
  isVersion,
  NONCE_HEADER,
  UPDATE_INSTRUCTION,
  VERSION,
} from '@doc-review/core/version';
import { CliError } from './errors';

/** How long one request of `doc-review publish` may wait for the server, in milliseconds. */
export const PUBLISH_TIMEOUT_MS = 60_000;

/** How long one request of the other commands may wait for the server, in milliseconds. */
export const REQUEST_TIMEOUT_MS = 30_000;

/** The answer of `GET /api/version`. */
export interface VersionInfo {
  version: string;
  clientVersions: { min: string };
  /**
   * Present when the request carried a nonce and the server holds the agent
   * token: the lowercase hex HMAC-SHA256 of the nonce, keyed with that token.
   */
  tokenProof?: string;
}

/**
 * The version information of the doc-review server at `url`, or null when no
 * doc-review server answers there. With a `nonce`, the request asks the
 * server to prove that it holds the agent token.
 */
export async function fetchVersion(
  url: string,
  timeoutMs = 2000,
  nonce?: string,
): Promise<VersionInfo | null> {
  try {
    const response = await fetch(`${url}/api/version`, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { [CLIENT_HEADER]: VERSION, ...(nonce !== undefined && { [NONCE_HEADER]: nonce }) },
    });
    if (!response.ok) return null;
    const body = (await response.json()) as Partial<VersionInfo>;
    if (typeof body.version !== 'string' || typeof body.clientVersions?.min !== 'string') {
      return null;
    }
    return body as VersionInfo;
  } catch {
    return null;
  }
}

/**
 * Stop when the server no longer supports this tool's version, and warn on
 * standard error when the server is newer, because a newer tool then exists.
 */
export function checkVersion(
  info: VersionInfo,
  warn: (line: string) => void,
  own: string = VERSION,
): void {
  const { version, clientVersions } = info;
  if (isVersion(clientVersions.min) && compareVersions(own, clientVersions.min) < 0) {
    throw new CliError(
      `This doc-review tool is version ${own}, and the server supports ${clientVersions.min} and newer. ${UPDATE_INSTRUCTION}`,
    );
  }
  if (isVersion(version) && compareVersions(version, own) > 0) {
    warn(
      `The server runs doc-review ${version}, which is newer than this tool's ${own}. ${UPDATE_INSTRUCTION}`,
    );
  }
}

interface Problem {
  title?: string;
  detail?: string;
  invalidParams?: { name: string; reason: string }[];
}

/** Sends the tool's requests to one server, with its version and the agent token. */
export class ApiClient {
  readonly url: string;
  private readonly token: string;

  constructor(url: string, token: string) {
    this.url = url;
    this.token = token;
  }

  async post<T>(path: string, body: unknown, timeoutMs: number): Promise<T> {
    return this.request<T>(path, { method: 'POST', body: JSON.stringify(body) }, timeoutMs);
  }

  async get<T>(path: string, timeoutMs: number): Promise<T> {
    return this.request<T>(path, { method: 'GET' }, timeoutMs);
  }

  /**
   * Sends one request and returns its JSON answer. The timeout covers the
   * whole exchange, including the read of the body.
   */
  private async request<T>(path: string, init: RequestInit, timeoutMs: number): Promise<T> {
    const signal = AbortSignal.timeout(timeoutMs);
    const timedOut = () =>
      new CliError(`The server at ${this.url} did not answer within ${timeoutMs / 1000} seconds.`);
    const response = await this.send(path, init, signal, timedOut);
    try {
      return (await response.json()) as T;
    } catch (error) {
      if (signal.aborted) throw timedOut();
      throw error;
    }
  }

  /**
   * Opens a Server-Sent Events stream and returns its body once the server
   * answers. `connectTimeoutMs` covers only the wait for that answer. The
   * caller reads the body and calls `close` when it is done with it.
   */
  async openStream(
    path: string,
    headers: Record<string, string>,
    connectTimeoutMs: number,
  ): Promise<{ body: ReadableStream<Uint8Array>; close: () => void }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), connectTimeoutMs);
    const timedOut = () =>
      new CliError(
        `The server at ${this.url} did not answer within ${connectTimeoutMs / 1000} seconds.`,
      );
    try {
      const response = await this.send(
        path,
        { method: 'GET', headers: { Accept: 'text/event-stream', ...headers } },
        controller.signal,
        timedOut,
      );
      if (!response.body) throw new CliError(`The server at ${this.url} sent no event stream.`);
      return { body: response.body, close: () => controller.abort() };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Sends one request and returns the response when its status is a success.
   * An error status becomes a `CliError` with the server's explanation.
   */
  private async send(
    path: string,
    init: RequestInit,
    signal: AbortSignal,
    timedOut: () => CliError,
  ): Promise<Response> {
    let response: Response;
    try {
      response = await fetch(`${this.url}${path}`, {
        ...init,
        signal,
        headers: {
          ...(init.headers as Record<string, string> | undefined),
          [CLIENT_HEADER]: VERSION,
          Authorization: `Bearer ${this.token}`,
          ...(init.body !== undefined && { 'Content-Type': 'application/json' }),
        },
      });
    } catch (error) {
      if (signal.aborted) throw timedOut();
      throw new ServerUnreachable(
        `Could not reach the server at ${this.url}: ${(error as Error).message}`,
      );
    }
    if (response.ok) return response;

    let problem: Problem = {};
    try {
      problem = (await response.json()) as Problem;
    } catch {
      if (signal.aborted) throw timedOut();
      // The body is not JSON. The status alone describes the failure.
    }
    if (response.status === 426) {
      throw new CliError(
        problem.detail ??
          `The server no longer supports this tool's version. ${UPDATE_INSTRUCTION}`,
      );
    }
    // The detail says what went wrong in a sentence. A 400 also lists each
    // parameter it rejects, which the detail may not name. Other statuses
    // name in their parameters only what the detail already says.
    const lines = [problem.detail ?? problem.title ?? `The server answered ${response.status}.`];
    if (response.status === 400) {
      for (const param of problem.invalidParams ?? []) {
        lines.push(`  ${param.name}: ${param.reason}`);
      }
    }
    throw new ServerRefusal(lines.join('\n'), response.status);
  }
}

/** The server could not be reached, such as while it restarts. */
export class ServerUnreachable extends CliError {}

/** The server answered with an error status. */
export class ServerRefusal extends CliError {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}
