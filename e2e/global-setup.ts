// Builds what the end-to-end tests run: the tool's bundle, which the
// launcher in bin/ runs, and the fake server's bundle. `npm run test:e2e`
// builds the web client first, and this checks that it did.
import { existsSync } from 'node:fs';
import { bundle, bundleAll } from '../scripts/bundle.mjs';
import { REPOSITORY_ROOT } from './harness';

export default async function setup(): Promise<void> {
  if (!existsSync(`${REPOSITORY_ROOT}packages/web/dist/index.html`)) {
    throw new Error('The web client is not built. Run npm run build, or npm run test:e2e.');
  }
  await Promise.all([
    bundleAll(),
    bundle({ entry: 'e2e/fake-server.ts', out: 'e2e/dist/fake-server.mjs' }),
  ]);
}
