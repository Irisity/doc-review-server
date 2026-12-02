import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

export interface TestDocument {
  /** The document's path, relative to the folder it came from. */
  name: string;
  source: string;
}

/** The folder of made-up documents committed with the repository. */
export const MADE_UP_DOCUMENTS = resolve(import.meta.dirname, '../../../test-documents');

/** The corpus folder that `DOC_REVIEW_CORPUS` names, or undefined when unset. */
export const CORPUS = process.env.DOC_REVIEW_CORPUS || undefined;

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
