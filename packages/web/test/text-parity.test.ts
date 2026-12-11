// @vitest-environment node
import { chromium, type Browser, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { formatFor, markdownFormat } from '@doc-review/core';
import {
  CORPUS,
  MADE_UP_DOCUMENTS,
  NO_CORPUS,
  readDocuments,
  type TestDocument,
} from '../../core/test/documents';

// The server computes each revision's rendered text from the hast tree, and
// the browser reads it from the DOM. Offsets only agree when the two texts
// do, so this test renders each document both ways and compares them.

let browser: Browser;
let page: Page;

beforeAll(async () => {
  const bundle = await build({
    entryPoints: [new URL('./parity-entry.ts', import.meta.url).pathname],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    logLevel: 'silent',
  });
  browser = await chromium.launch();
  page = await browser.newPage();
  await page.setContent('<!doctype html><html><body><div id="document"></div></body></html>');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

async function browserText(html: string, format = 'markdown'): Promise<string> {
  return page.evaluate(([h, f]) => window.visibleTextOf(h, f), [html, format] as const);
}

interface Mismatch {
  name: string;
  at: number;
  server: string;
  browser: string;
}

/** Where the server's and the browser's text first differ, or null when they match. */
async function compare(document: TestDocument): Promise<Mismatch | null> {
  const format = formatFor(document.name);
  const source = format.normalize(document.source);
  const { html, rendered } = format.render(source);
  const browser = await browserText(html, format.name);
  if (browser === rendered.text) return null;
  let at = 0;
  while (at < browser.length && browser[at] === rendered.text[at]) at++;
  const around = (text: string) => JSON.stringify(text.slice(Math.max(0, at - 40), at + 40));
  return { name: document.name, at, server: around(rendered.text), browser: around(browser) };
}

describe('text parity on the made-up documents', () => {
  const documents = readDocuments(MADE_UP_DOCUMENTS);

  it.each(documents.map((document) => [document.name, document] as const))(
    '%s renders the same text on the server and in the browser',
    async (_, document) => {
      expect(await compare(document)).toBeNull();
    },
  );

  it('differs on a document with Windows line endings unless the server converts them', async () => {
    const document = documents.find((d) => d.name === 'windows-line-endings.md')!;
    const { html, rendered } = markdownFormat.render(document.source);
    expect(await browserText(html)).not.toBe(rendered.text);
  });
});

describe.skipIf(!CORPUS)(
  `text parity on the corpus${CORPUS ? '' : ` (skipped: ${NO_CORPUS})`}`,
  () => {
    it('renders the same text on the server and in the browser for every document', async () => {
      const documents = readDocuments(CORPUS!);
      expect(documents.length).toBeGreaterThan(0);
      const mismatches: Mismatch[] = [];
      for (const document of documents) {
        const mismatch = await compare(document);
        if (mismatch) mismatches.push(mismatch);
      }
      console.log(
        `Text parity: ${documents.length - mismatches.length} of ${documents.length} corpus documents match.`,
      );
      expect(mismatches.slice(0, 10)).toEqual([]);
      expect(mismatches.length).toBe(0);
    }, 600_000);
  },
);
