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

function markdownFiles(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

/**
 * Every markdown document under `folder`, with identical contents read once.
 * The folder's own README.md describes the folder and isn't a test document.
 */
export function readDocuments(folder: string): TestDocument[] {
  const seen = new Set<string>();
  const documents: TestDocument[] = [];
  for (const path of markdownFiles(folder)) {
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
  before: string;
  after: string;
}

/** Every folder under `folder` that holds a `before.md` and an `after.md`, in name order. */
export function readPairs(folder: string): DocumentPair[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name === 'before.md')
    .map((entry) => entry.parentPath)
    .filter((pair) => existsSync(join(pair, 'after.md')))
    .sort()
    .map((pair) => ({
      name: relative(folder, pair),
      before: readFileSync(join(pair, 'before.md'), 'utf8'),
      after: readFileSync(join(pair, 'after.md'), 'utf8'),
    }));
}
