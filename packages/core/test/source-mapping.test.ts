import { describe, expect, it } from 'vitest';
import { formatFor } from '../src/formats';
import { CORPUS, MADE_UP_DOCUMENTS, NO_CORPUS, readDocuments } from './documents';
import { checkTrace } from './source-check';

// Each traced character must come from source characters that render as it.
// A trace that lands on the wrong text breaks that, as long as the wrong
// text differs, so these tests count every such character as a failure.

/** Runs of visible rendered text that the trace doesn't reach. */
function untracedRuns(name: string, source: string): string[] {
  const { rendered } = formatFor(name).render(source);
  const runs: string[] = [];
  let run = '';
  for (let i = 0; i < rendered.text.length; i++) {
    if (rendered.sourceStart[i] === -1) {
      run += rendered.text[i];
    } else if (run) {
      if (run.trim()) runs.push(run.trim());
      run = '';
    }
  }
  if (run.trim()) runs.push(run.trim());
  return runs;
}

describe('source mapping on the made-up documents', () => {
  const documents = readDocuments(MADE_UP_DOCUMENTS);

  it.each(documents.map((document) => [document.name, document] as const))(
    '%s traces every character to source that renders as it',
    (_, document) => {
      const format = formatFor(document.name);
      const source = format.normalize(document.source);
      expect(checkTrace(source, format.render(source).rendered).wrong).toEqual([]);
    },
  );

  it.each(documents.map((document) => [document.name, document] as const))(
    '%s leaves only generated text untraced',
    (_, document) => {
      const source = formatFor(document.name).normalize(document.source);
      // The footnote section's heading, its back link and the footnote's
      // number are the only text the renderer writes itself.
      const generated = document.name === 'inline.md' ? ['1', 'Footnotes', '↩'] : [];
      expect(untracedRuns(document.name, source)).toEqual(generated);
    },
  );
});

describe.skipIf(!CORPUS)(
  `source mapping on the corpus${CORPUS ? '' : ` (skipped: ${NO_CORPUS})`}`,
  () => {
    it('traces every character to source that renders as it, and nearly all text', () => {
      let visible = 0;
      let traced = 0;
      const wrong: { name: string; char: string; source: string }[] = [];
      for (const document of readDocuments(CORPUS!)) {
        const format = formatFor(document.name);
        const source = format.normalize(document.source);
        const report = checkTrace(source, format.render(source).rendered);
        visible += report.visible;
        traced += report.traced;
        for (const w of report.wrong) wrong.push({ name: document.name, ...w });
      }
      const share = traced / visible;
      console.log(
        `Source mapping: ${traced} of ${visible} visible corpus characters traced (${(100 * share).toFixed(3)}%).`,
      );
      expect(wrong.slice(0, 10)).toEqual([]);
      // The design allows about one character in a hundred to stay untraced.
      // The corpus traces 99.99%, so a share below 99.9% means a change broke
      // a case the corpus covers.
      expect(share).toBeGreaterThan(0.999);
    }, 600_000);
  },
);
