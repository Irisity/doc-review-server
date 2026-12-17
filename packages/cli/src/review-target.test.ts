import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readTarget } from './review-target';

describe('readTarget', () => {
  let checkout: string;

  beforeEach(() => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'doc-review-target-')));
    checkout = join(root, 'checkout');
    mkdirSync(join(checkout, 'docs'), { recursive: true });
    execFileSync('git', ['init', '-q', checkout]);
    execFileSync('git', [
      '-C',
      checkout,
      'remote',
      'add',
      'origin',
      'git@github.com:Irisity/example.git',
    ]);
  });

  afterEach(() => {
    rmSync(join(checkout, '..'), { recursive: true, force: true });
  });

  it('names a file that the checkout holds by its repository and path', () => {
    writeFileSync(join(checkout, 'docs', 'plan.md'), '# Plan\n');

    expect(readTarget('docs/plan.md', checkout)).toEqual({
      document: { repository: 'Irisity/example', path: 'docs/plan.md' },
      argument: 'docs/plan.md',
    });
  });

  it('names a file that the checkout holds without reading it', () => {
    writeFileSync(join(checkout, 'docs', 'plan.md'), Buffer.from([0xff, 0xfe, 0xfd]));

    expect(readTarget('docs/plan.md', checkout)).toEqual({
      document: { repository: 'Irisity/example', path: 'docs/plan.md' },
      argument: 'docs/plan.md',
    });
  });

  it('names a file reached through a linked folder by its path in the repository', () => {
    const link = join(checkout, '..', 'link');
    symlinkSync(checkout, link);

    expect(readTarget('docs/plans/gone.md', link)).toEqual({
      document: { repository: 'Irisity/example', path: 'docs/plans/gone.md' },
      argument: 'docs/plans/gone.md',
    });
  });

  it('names a file that the checkout does not hold by its repository and path', () => {
    expect(readTarget('docs/plans/gone.md', checkout)).toEqual({
      document: { repository: 'Irisity/example', path: 'docs/plans/gone.md' },
      argument: 'docs/plans/gone.md',
    });
  });

  it('names a file under a folder that has become a regular file', () => {
    rmSync(join(checkout, 'docs'), { recursive: true });
    writeFileSync(join(checkout, 'docs'), 'text');

    expect(readTarget('docs/plan.md', checkout)).toEqual({
      document: { repository: 'Irisity/example', path: 'docs/plan.md' },
      argument: 'docs/plan.md',
    });
  });

  it('refuses a folder', () => {
    expect(() => readTarget('docs', checkout)).toThrow(
      'docs is a folder. Name one review, or one of its files.',
    );
  });
});
