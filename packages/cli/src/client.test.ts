import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiClient, checkVersion } from './client';
import { CliError } from './errors';

describe('ApiClient', () => {
  let server: Server | undefined;

  afterEach(async () => {
    server?.closeAllConnections();
    await new Promise((resolve) => server?.close(resolve));
    server = undefined;
  });

  it('gives up on a server that accepts the request and never answers', async () => {
    server = createServer(() => {});
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const url = `http://127.0.0.1:${port}`;
    const client = new ApiClient(url, 'token');

    const failure = await client.post('/api/v1/publish', {}, 50).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(CliError);
    expect((failure as CliError).message).toBe(
      `The server at ${url} did not answer within 0.05 seconds.`,
    );
  });

  it.each([200, 400])(
    'gives up on a server that answers %i and never finishes the body',
    async (status) => {
      server = createServer((_request, response) => {
        response.writeHead(status, { 'Content-Type': 'application/json' });
        response.write('{"partial":');
      });
      await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as AddressInfo;
      const url = `http://127.0.0.1:${port}`;
      const client = new ApiClient(url, 'token');

      const failure = await client.post('/api/v1/publish', {}, 50).catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(CliError);
      expect((failure as CliError).message).toBe(
        `The server at ${url} did not answer within 0.05 seconds.`,
      );
    },
  );
});

describe('checkVersion', () => {
  it('stops with the update instruction when the server no longer supports the tool', () => {
    const info = { version: '0.3.0', clientVersions: { min: '0.2.0' } };

    expect(() => checkVersion(info, () => {}, '0.1.5')).toThrow(/git pull and then npm run build/);
  });

  it('warns when the server is newer than the tool', () => {
    const warnings: string[] = [];

    checkVersion(
      { version: '0.2.0', clientVersions: { min: '0.1.0' } },
      (line) => warnings.push(line),
      '0.1.0',
    );

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('newer than this tool');
  });

  it('says nothing when the server runs the same version', () => {
    const warnings: string[] = [];

    checkVersion(
      { version: '0.1.0', clientVersions: { min: '0.1.0' } },
      (line) => warnings.push(line),
      '0.1.0',
    );

    expect(warnings).toEqual([]);
  });
});
