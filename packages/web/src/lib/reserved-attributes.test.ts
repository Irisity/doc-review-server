import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isReservedDataAttribute } from '@doc-review/core';
import { describe, expect, it } from 'vitest';

const SOURCE = join(import.meta.dirname, '..');

/** Every `data-*` name that the web client's own code uses, outside its tests. */
function dataNamesInSource(): Set<string> {
  const names = new Set<string>();
  for (const entry of readdirSync(SOURCE, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.tsx?$/.test(entry.name) || /\.test\.tsx?$/.test(entry.name)) {
      continue;
    }
    const text = readFileSync(join(entry.parentPath, entry.name), 'utf8');
    for (const match of text.matchAll(/\bdata-[a-z][a-z0-9-]*[a-z0-9](?![-\w$*{])/g))
      names.add(match[0]);
  }
  return names;
}

describe('the reserved data attributes', () => {
  it('cover every data attribute that the page uses, so a document cannot fake one', () => {
    const uncovered = [...dataNamesInSource()].filter((name) => !isReservedDataAttribute(name));
    expect(uncovered).toEqual([]);
  });
});
