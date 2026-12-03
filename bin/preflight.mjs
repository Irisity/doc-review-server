// Checks that both launchers run before they load the built code. This file
// avoids syntax that an old Node.js can't parse, so an author on an old
// version gets the message about Node.js and not a syntax error.
import { accessSync } from 'node:fs';

/**
 * The reason `program` can't run here, or null when it can.
 * @param {string} program
 * @param {string} platform
 * @param {string} nodeVersion
 * @returns {string | null}
 */
export function unsupportedReason(program, platform, nodeVersion) {
  if (platform === 'win32') {
    return (
      program +
      ' does not run on native Windows, because Node.js cannot keep its token file private there. ' +
      'Run it, and your agent, inside WSL.'
    );
  }
  // node:sqlite loads without a flag from Node.js 22.13.
  var parts = nodeVersion.split('.');
  var major = Number(parts[0]);
  var minor = Number(parts[1]);
  if (!(major > 22 || (major === 22 && minor >= 13))) {
    return (
      program +
      ' needs Node.js 22.13 or newer, and this is Node.js ' +
      nodeVersion +
      '. Install a newer Node.js from https://nodejs.org/.'
    );
  }
  return null;
}

/**
 * Exit with a message when `program` can't run here.
 * @param {string} program
 */
export function preflight(program) {
  var reason = unsupportedReason(program, process.platform, process.versions.node);
  if (reason) {
    process.stderr.write(reason + '\n');
    process.exit(1);
  }
}

/**
 * Import a built bundle, or exit with a message saying how to build it.
 * @param {URL} bundle
 */
export async function importBundle(bundle) {
  try {
    accessSync(bundle);
  } catch {
    process.stderr.write(
      bundle.pathname +
        ' is missing. Run npm install and npm run build in the doc-review-server clone.\n',
    );
    process.exit(1);
  }
  await import(bundle.href);
}
