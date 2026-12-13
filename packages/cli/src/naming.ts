import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { basename, dirname, relative, sep } from 'node:path';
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
 * `absolutePath` must name an existing file, and symbolic links in it must
 * already be resolved.
 */
export function nameDocument(absolutePath: string): NamedDocument {
  const folder = dirname(absolutePath);
  const top = git(folder, ['rev-parse', '--show-toplevel']);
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
