#!/usr/bin/env node
// Builds the test corpus from local git checkouts.
//
// Usage: node scripts/build-corpus.mjs <output-folder> <repository>...
//
// For each markdown or HTML file that a repository tracks, the script takes the
// file's last eleven committed versions and writes each pair of consecutive
// versions that differ. The anchoring tests re-anchor comments from the
// before version to the after version, and the text-parity test renders
// every version.
//
// The corpus holds documents from repositories with their own access rules,
// so the output folder must lie outside this repository. The tests read
// ~/doc-review-corpus, or the folder that DOC_REVIEW_CORPUS names.
//
// Layout of the output folder:
//   <repository>/<file path>/<NN>-<commit>/before.md, or before.html for HTML
//   <repository>/<file path>/<NN>-<commit>/after.md, or after.html for HTML
//   <repository>/<file path>/<NN>-<commit>/pair.json
//   corpus.json

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';

/** Pairs taken per file, newest first. */
const MAX_PAIRS_PER_FILE = 10;
/** The largest revision the server accepts. */
const MAX_BYTES = 2 * 1024 * 1024;
/** Folders whose documents belong to another project. */
const SKIPPED_FOLDERS = ['deps/', 'node_modules/', 'vendor/'];

const repositoryRoot = resolve(dirname(new URL(import.meta.url).pathname), '..');

/**
 * Run git in `repository` and return its standard output.
 * @param {string} repository
 * @param {string[]} args
 * @returns {Buffer}
 */
function git(repository, args) {
  return execFileSync('git', ['-C', repository, ...args], {
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

/**
 * @param {string} message
 * @returns {never}
 */
function fail(message) {
  console.error(message);
  process.exit(1);
}

/**
 * @param {string} folder
 * @returns {boolean}
 */
function isInsideThisRepository(folder) {
  const path = relative(repositoryRoot, folder);
  return path === '' || (!path.startsWith('..') && !path.startsWith('/'));
}

const [output, ...repositories] = process.argv.slice(2);
if (!output || repositories.length === 0) {
  fail('Usage: node scripts/build-corpus.mjs <output-folder> <repository>...');
}
const outputFolder = resolve(output);
if (isInsideThisRepository(outputFolder)) {
  fail(`The corpus must stay outside this repository, and ${outputFolder} is inside it.`);
}
if (existsSync(outputFolder) && readdirSync(outputFolder).length > 0) {
  fail(`${outputFolder} is not empty. Choose a new folder, or empty this one first.`);
}

/** @type {{ repository: string, head: string, files: number, pairs: number }[]} */
const summary = [];
for (const repository of repositories.map((r) => resolve(r))) {
  const name = basename(repository);
  const head = git(repository, ['rev-parse', 'HEAD']).toString().trim();
  const files = git(repository, ['ls-files', '-z', '--', '*.md', '*.html', '*.htm'])
    .toString()
    .split('\0')
    .filter((file) => file && !SKIPPED_FOLDERS.some((folder) => file.startsWith(folder)));
  let pairs = 0;
  for (const file of files) {
    const extension = /\.html?$/i.test(file) ? '.html' : '.md';
    const commits = git(repository, [
      'log',
      '--format=%H',
      `-n${MAX_PAIRS_PER_FILE + 1}`,
      '--',
      file,
    ])
      .toString()
      .split('\n')
      .filter(Boolean)
      .reverse();
    /** @type {Buffer | null} */
    let previous = null;
    let index = 0;
    for (const commit of commits) {
      /** @type {Buffer | null} */
      let current;
      try {
        current = git(repository, ['show', `${commit}:${file}`]);
      } catch {
        // The commit deleted or renamed the file.
        current = null;
      }
      if (current && current.length > MAX_BYTES) current = null;
      if (previous && current && !previous.equals(current)) {
        index++;
        const folder = join(
          outputFolder,
          name,
          file,
          `${String(index).padStart(2, '0')}-${commit.slice(0, 8)}`,
        );
        mkdirSync(folder, { recursive: true });
        writeFileSync(join(folder, `before${extension}`), previous);
        writeFileSync(join(folder, `after${extension}`), current);
        writeFileSync(
          join(folder, 'pair.json'),
          JSON.stringify({ repository: name, path: file, commit }, null, 2) + '\n',
        );
        pairs++;
      }
      previous = current;
    }
  }
  summary.push({ repository: name, head, files: files.length, pairs });
  console.log(`${name}: ${pairs} pairs from ${files.length} markdown and HTML files`);
}
mkdirSync(outputFolder, { recursive: true });
writeFileSync(join(outputFolder, 'corpus.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(
  `Wrote the corpus to ${outputFolder}. The tests read ~/doc-review-corpus, or the folder that DOC_REVIEW_CORPUS names.`,
);
