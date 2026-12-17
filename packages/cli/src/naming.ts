import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { CliError } from './errors';

/** A document's name: its repository and its path from the repository's root. */
export interface DocumentName {
  repository: string;
  path: string;
}

/** A document's name, and whether its file sits in a git repository. */
export interface NamedDocument extends DocumentName {
  /**
   * Whether the file sits in a git repository. Outside one, the document's
   * folder stands for the repository, and `path` is the file name.
   */
  inRepository: boolean;
}

/**
 * Name the file at `absolutePath`, as the design's agent workflow describes.
 *
 * - In a git repository with an `origin` remote, the repository is the
 *   remote's owner and repository, such as `Irisity/irisplus-ent`.
 * - In a repository without a usable `origin`, it is the root folder's name.
 * - Outside any repository, the repository is the file's folder name, and the
 *   path is the file name.
 *
 * Symbolic links in `absolutePath` must already be resolved, as
 * `resolveLinks` does. The file and its folders need not exist. A missing
 * file then gets the name of the repository whose folder holds its nearest
 * existing folder. So a file in a submodule that the checkout lacks, or has
 * not initialized, gets the outer repository's name.
 */
export function nameDocument(absolutePath: string): NamedDocument {
  const folder = dirname(absolutePath);
  const top = git(nearestFolder(folder), ['rev-parse', '--show-toplevel']);
  if (top === null) {
    return { repository: basename(folder), path: basename(absolutePath), inRepository: false };
  }
  const root = realpathSync(top);
  const path = relative(root, absolutePath).split(sep).join('/');
  const remote = git(root, ['remote', 'get-url', 'origin']);
  const repository = (remote !== null && repositoryFromRemote(remote)) || basename(root);
  return { repository, path, inRepository: true };
}

/**
 * `absolutePath` with the symbolic links resolved in the part of it that
 * exists. The part that does not exist, such as a file that the checkout does
 * not hold, stays as written. The function refuses a symbolic link whose
 * target does not exist, because the tool cannot tell which document it names.
 */
export function resolveLinks(absolutePath: string): string {
  const existing = nearestExisting(absolutePath);
  const missing = relative(existing, absolutePath);
  if (missing !== '' && statSync(existing).isDirectory()) {
    const first = join(existing, missing.split(sep)[0]);
    if (lstatSync(first, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new CliError(
        `${first} is a symbolic link to a path that does not exist, so the tool cannot tell which document it names.`,
      );
    }
  }
  return join(realpathSync(existing), missing);
}

/** `path` itself when it exists, or else its nearest folder that exists. */
function nearestExisting(path: string): string {
  let existing = path;
  while (!existsSync(existing) && dirname(existing) !== existing) existing = dirname(existing);
  return existing;
}

/** `path` itself when it is a folder that exists, or else its nearest ancestor that is one. */
function nearestFolder(path: string): string {
  let existing = path;
  while (
    !statSync(existing, { throwIfNoEntry: false })?.isDirectory() &&
    dirname(existing) !== existing
  ) {
    existing = dirname(existing);
  }
  return existing;
}

/**
 * The owner and repository that a remote's address names, such as
 * `Irisity/irisplus-ent`, or null when the address has fewer than two path
 * segments. SSH and HTTPS addresses of one repository give the same name.
 */
export function repositoryFromRemote(remote: string): string | null {
  let path: string;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(remote)) {
    try {
      path = new URL(remote).pathname;
    } catch {
      return null;
    }
  } else {
    // The scp-like form, such as git@github.com:Irisity/irisplus-ent.git, or
    // a local path.
    const scp = /^(?:[^@/]+@)?[^:/]+:(.+)$/.exec(remote);
    path = scp ? scp[1] : remote;
  }
  const segments = path
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
    .split('/')
    .filter((segment) => segment !== '');
  return segments.length >= 2 ? segments.slice(-2).join('/') : null;
}

/** Git's trimmed output, or null when git fails, such as outside a repository. */
function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new CliError(
        'The doc-review tool needs git to name documents, and git is not installed.',
      );
    }
    return null;
  }
}
