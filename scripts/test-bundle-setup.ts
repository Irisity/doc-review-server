// The tests that start the server or the tool as processes run the bundles
// in dist/, through the launchers in bin/. This builds those bundles from the
// current source before such tests run.
import { bundleAll } from './bundle.mjs';

export default async function setup(): Promise<void> {
  await bundleAll();
}
