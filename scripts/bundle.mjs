#!/usr/bin/env node
// Bundles the server and the doc-review tool, each into one file that the
// launchers in bin/ run:
//   packages/server/dist/doc-review-server.mjs
//   packages/cli/dist/doc-review.mjs
//
// The tests that start real processes call bundleAll() first. Several test
// projects may do that at once, so each file is written to a temporary name
// and renamed into place, and no process ever runs half a file.

import { build } from 'esbuild';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Some bundled packages are CommonJS and call require. An ES module has no
// require of its own, so the bundle creates one.
const REQUIRE_BANNER =
  "import { createRequire as __createRequire } from 'node:module';\n" +
  'const require = __createRequire(import.meta.url);';

// The tool renders documents to find the images they name, so it carries
// core's parsers. It ships to every author, and the design asks it to stay
// well under one megabyte, so it is minified. The server stays readable.
const BUNDLES = [
  { entry: 'packages/server/src/main.ts', out: 'packages/server/dist/doc-review-server.mjs' },
  { entry: 'packages/cli/src/main.ts', out: 'packages/cli/dist/doc-review.mjs', minify: true },
];

/** Bundle the server and the tool. */
export async function bundleAll() {
  await Promise.all(BUNDLES.map(bundle));
}

/**
 * Bundle one entry file into one ES module, with paths from the repository's
 * root. The end-to-end tests bundle their server this way.
 *
 * @param {{ entry: string, out: string, minify?: boolean }} target
 */
export async function bundle({ entry, out, minify = false }) {
  const result = await build({
    entryPoints: [resolve(root, entry)],
    outfile: resolve(root, out),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    banner: { js: REQUIRE_BANNER },
    minify,
    write: false,
    logLevel: 'warning',
  });
  for (const file of result.outputFiles) {
    mkdirSync(dirname(file.path), { recursive: true });
    const temporary = `${file.path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    writeFileSync(temporary, file.contents);
    renameSync(temporary, file.path);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await bundleAll();
}
