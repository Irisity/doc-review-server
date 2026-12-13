import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nameDocument, repositoryFromRemote } from './naming';

describe('repositoryFromRemote', () => {
  it('gives SSH and HTTPS remotes of one repository the same name', () => {
    const remotes = [
      'git@github.com:Irisity/irisplus-ent.git',
      'https://github.com/Irisity/irisplus-ent.git',
      'https://github.com/Irisity/irisplus-ent',
      'ssh://git@github.com/Irisity/irisplus-ent.git',
      'https://user:secret@github.com/Irisity/irisplus-ent/',
    ];

    for (const remote of remotes) {
      expect(repositoryFromRemote(remote), remote).toBe('Irisity/irisplus-ent');
    }
  });

  it('takes the last two segments of a longer path', () => {
    expect(repositoryFromRemote('https://gitlab.example/group/sub/project.git')).toBe(
      'sub/project',
    );
  });

  it('gives null for an address with only one segment', () => {
    expect(repositoryFromRemote('https://example.com/project.git')).toBeNull();
    expect(repositoryFromRemote('project')).toBeNull();
  });
});

describe('nameDocument', () => {
  let root: string;

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'doc-review-naming-')));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function repository(name: string, origin?: string): string {
    const dir = join(root, name);
    mkdirSync(join(dir, 'docs'), { recursive: true });
    execFileSync('git', ['init', '-q', dir]);
    if (origin) execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', origin]);
    writeFileSync(join(dir, 'docs', 'plan.md'), '# Plan\n');
    return dir;
  }

  it('names a file by its origin remote and its path from the root', () => {
    const dir = repository('checkout', 'git@github.com:Irisity/irisplus-ent.git');

    expect(nameDocument(join(dir, 'docs', 'plan.md'))).toEqual({
      repository: 'Irisity/irisplus-ent',
      path: 'docs/plan.md',
      inRepository: true,
    });
  });

  it('gives two checkouts of one repository the same name', () => {
    const one = repository('one', 'git@github.com:Irisity/go-common.git');
    const two = repository('two', 'https://github.com/Irisity/go-common.git');

    expect(nameDocument(join(one, 'docs', 'plan.md'))).toEqual(
      nameDocument(join(two, 'docs', 'plan.md')),
    );
  });

  it('names a repository without an origin remote by its root folder', () => {
    const dir = repository('local-only');

    expect(nameDocument(join(dir, 'docs', 'plan.md'))).toEqual({
      repository: 'local-only',
      path: 'docs/plan.md',
      inRepository: true,
    });
  });

  it('names a file outside any repository by its folder and file name', () => {
    const folder = join(root, 'notes');
    mkdirSync(folder);
    writeFileSync(join(folder, 'idea.md'), 'idea\n');

    expect(nameDocument(join(folder, 'idea.md'))).toEqual({
      repository: 'notes',
      path: 'idea.md',
      inRepository: false,
    });
  });
});
