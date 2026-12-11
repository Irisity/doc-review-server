import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';

export interface TestDocument {
  /** The document's path, relative to the folder it came from. */
  name: string;
  source: string;
}

/** The folder of made-up documents committed with the repository. */
export const MADE_UP_DOCUMENTS = resolve(import.meta.dirname, '../../../test-documents');

/** Where the tests look for the corpus when `DOC_REVIEW_CORPUS` is unset. */
export const DEFAULT_CORPUS = join(homedir(), 'doc-review-corpus');

/**
 * The corpus folder, or undefined when the tests have none.
 *
 * - When `DOC_REVIEW_CORPUS` is set, the tests use the folder it names. A
 *   folder that doesn't exist then fails the corpus tests, because someone
 *   asked for it.
 * - Otherwise the tests use `~/doc-review-corpus` when that folder exists.
 */
export function findCorpus(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env.DOC_REVIEW_CORPUS) return env.DOC_REVIEW_CORPUS;
  return existsSync(DEFAULT_CORPUS) ? DEFAULT_CORPUS : undefined;
}

export const CORPUS = findCorpus();

/** Why the corpus tests skip, for their names and the warning at the start of a run. */
export const NO_CORPUS = `no corpus: DOC_REVIEW_CORPUS is unset and ${DEFAULT_CORPUS} does not exist`;

/** The file names of documents: markdown, and from milestone 4 HTML. */
const DOCUMENT_NAME = /\.(?:md|html?)$/i;

function documentFiles(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && DOCUMENT_NAME.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

/**
 * Every markdown and HTML document under `folder`, with identical contents
 * read once. The folder's own README.md describes the folder and isn't a
 * test document.
 */
export function readDocuments(folder: string): TestDocument[] {
  const seen = new Set<string>();
  const documents: TestDocument[] = [];
  for (const path of documentFiles(folder)) {
    const name = relative(folder, path);
    if (name === 'README.md') continue;
    const source = readFileSync(path, 'utf8');
    const hash = createHash('sha256').update(source).digest('hex');
    if (seen.has(hash)) continue;
    seen.add(hash);
    documents.push({ name, source });
  }
  return documents;
}

/** Two versions of one document, for the anchoring tests. */
export interface DocumentPair {
  /** The folder holding the pair, relative to the folder it came from. */
  name: string;
  /** The name of the pair's files without `before` or `after`, such as `.md`, which sets the format. */
  extension: string;
  before: string;
  after: string;
}

/** The extensions of a pair's files, one per format. */
const PAIR_EXTENSIONS = ['.md', '.html'];

/**
 * Every folder under `folder` that holds a `before.md` and an `after.md`, or a
 * `before.html` and an `after.html`, in name order.
 */
export function readPairs(folder: string): DocumentPair[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .flatMap((entry) => {
      const extension = PAIR_EXTENSIONS.find((e) => entry.name === `before${e}`);
      if (!extension || !existsSync(join(entry.parentPath, `after${extension}`))) return [];
      return [{ folder: entry.parentPath, extension }];
    })
    .sort((a, b) => (a.folder + a.extension).localeCompare(b.folder + b.extension))
    .map(({ folder: pair, extension }) => ({
      name: relative(folder, pair),
      extension,
      before: readFileSync(join(pair, `before${extension}`), 'utf8'),
      after: readFileSync(join(pair, `after${extension}`), 'utf8'),
    }));
}
