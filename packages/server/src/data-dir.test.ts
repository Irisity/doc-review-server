import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  dataDirPath,
  prepareDataDir,
  readOrCreateSecret,
  readServerInfo,
  removeServerInfo,
  writeServerInfo,
} from './data-dir';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'doc-review-data-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('dataDirPath', () => {
  it('uses DOC_REVIEW_DATA_DIR when it is set', () => {
    expect(dataDirPath({ DOC_REVIEW_DATA_DIR: '/somewhere' })).toBe('/somewhere');
  });

  it('defaults to a folder under ~/.local/share', () => {
    expect(dataDirPath({})).toBe(join(homedir(), '.local', 'share', 'doc-review-server'));
  });
});

describe('prepareDataDir', () => {
  it('makes an existing folder readable only by its owner', () => {
    chmodSync(dir, 0o755);

    prepareDataDir(dir);

    expect(statSync(dir).mode & 0o777).toBe(0o700);
  });
});

describe('readOrCreateSecret', () => {
  it('creates a secret file readable only by its owner', () => {
    const file = join(dir, 'agent-token');

    const secret = readOrCreateSecret(file);

    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it('reuses the secret that the file already holds', () => {
    const file = join(dir, 'agent-token');
    writeFileSync(file, 'existing-secret\n', { mode: 0o600 });

    expect(readOrCreateSecret(file)).toBe('existing-secret');
  });

  it('refuses a secret file that other accounts can read', () => {
    const file = join(dir, 'agent-token');
    writeFileSync(file, 'exposed\n');
    chmodSync(file, 0o644);

    expect(() => readOrCreateSecret(file)).toThrow(/readable by other accounts/);
  });
});

describe('server records', () => {
  it('reads back the record it wrote', () => {
    writeServerInfo(dir, { url: 'http://127.0.0.1:6380', pid: 42 });

    expect(readServerInfo(dir)).toEqual({ url: 'http://127.0.0.1:6380', pid: 42 });
  });

  it("keeps a record that another server's process wrote", () => {
    writeServerInfo(dir, { url: 'http://127.0.0.1:6380', pid: 42 });

    removeServerInfo(dir, 43);

    expect(readFileSync(join(dir, 'server.json'), 'utf8')).toContain('"pid":42');
  });

  it("removes the record of the server's own process", () => {
    writeServerInfo(dir, { url: 'http://127.0.0.1:6380', pid: 42 });

    removeServerInfo(dir, 42);

    expect(readServerInfo(dir)).toBeNull();
  });
});
