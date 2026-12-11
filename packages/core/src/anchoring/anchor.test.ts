import { describe, expect, it } from 'vitest';
import { htmlFormat } from '../html/plugin';
import { renderMarkdownRevision } from '../markdown/plugin';
import {
  anchorLines,
  placeSelection,
  reanchor,
  type Anchor,
  type ReanchorOptions,
  type RevisionText,
  type Selection,
} from './anchor';

function revision(source: string): RevisionText {
  return { source, rendered: renderMarkdownRevision(source).rendered };
}

/** A selection of `quote`'s first occurrence in the rendered text, as a browser sends it. */
function select(rev: RevisionText, quote: string, occurrence = 0): Selection {
  const { text } = rev.rendered;
  let at = text.indexOf(quote);
  for (let i = 0; i < occurrence; i++) at = text.indexOf(quote, at + 1);
  if (at === -1) throw new Error(`${quote} is not in ${text}`);
  return {
    quote,
    prefix: text.slice(Math.max(0, at - 40), at),
    suffix: text.slice(at + quote.length, at + quote.length + 40),
    offset: at,
  };
}

function place(
  source: string,
  quote: string,
  occurrence = 0,
): { rev: RevisionText; anchor: Anchor } {
  const rev = revision(source);
  const anchor = placeSelection(rev, select(rev, quote, occurrence));
  if (!anchor) throw new Error(`could not place ${quote}`);
  return { rev, anchor };
}

function carry(
  from: { rev: RevisionText; anchor: Anchor },
  nextSource: string,
  options: Partial<ReanchorOptions> = {},
): { next: RevisionText; anchor: Anchor } {
  const next = revision(nextSource);
  const anchor = reanchor({ anchor: from.anchor, revision: from.rev }, next, {
    approximate: true,
    ...options,
  });
  return { next, anchor };
}

/** The rendered text an anchor sits on. */
function textOf(next: RevisionText, anchor: Anchor): string | null {
  return anchor.range && next.rendered.text.slice(anchor.range.start, anchor.range.end);
}

const DOC = [
  '# Probe',
  '',
  'The probe runs every 30 seconds.',
  '',
  'Results go to the store.',
  '',
  '- The probe runs every 30 seconds.',
].join('\n');

describe('placeSelection', () => {
  it('places a quote on the server text, choosing the repeat by context', () => {
    const rev = revision(DOC);
    const quote = 'The probe runs every 30 seconds.';
    // The context is the second repeat's, and the offset points at the first.
    const selection = { ...select(rev, quote, 1), offset: rev.rendered.text.indexOf(quote) };
    const anchor = placeSelection(rev, selection)!;
    expect(anchor.status).toBe('placed');
    expect(anchor.range!.start).toBe(rev.rendered.text.lastIndexOf('The probe runs'));
    expect(DOC.slice(anchor.span!.start, anchor.span!.end)).toBe(
      'The probe runs every 30 seconds.',
    );
    expect(DOC.lastIndexOf('The probe')).toBe(anchor.span!.start);
  });

  it('places a quote whose browser offset has drifted', () => {
    const rev = revision(DOC);
    const anchor = placeSelection(rev, { ...select(rev, 'Results go'), offset: 0 });
    expect(textOf(rev, anchor!)).toBe('Results go');
  });

  it('places nothing for a quote the revision lacks', () => {
    const rev = revision(DOC);
    expect(placeSelection(rev, { quote: 'absent', prefix: '', suffix: '', offset: 0 })).toBeNull();
  });

  it('never places text on a diagram code that holds the same words', () => {
    const rev = revision('```mermaid\ngraph TD\n  A[Start]\n```\n\nStart');
    const anchor = placeSelection(rev, { quote: 'Start', prefix: '', suffix: '', offset: 0 });
    expect(anchor!.range!.start).toBe(rev.rendered.text.lastIndexOf('Start'));
  });
});

const DIAGRAM = [
  'Intro.',
  '',
  '```mermaid',
  'graph LR',
  '  cli[doc-review CLI] --> api[HTTP API]',
  '```',
].join('\n');

function placeLabel(source: string, label: string, diagramIndex = 0) {
  const rev = revision(source);
  const anchor = placeSelection(rev, {
    quote: label,
    prefix: 'browser before ',
    suffix: ' browser after',
    offset: 9999,
    diagramIndex,
  });
  if (!anchor) throw new Error('could not place the label');
  return { rev, anchor };
}

describe('placeSelection on a diagram', () => {
  it('anchors a label to the fenced block, keeping the browser context', () => {
    const { rev, anchor } = placeLabel(DIAGRAM, 'doc-review CLI');
    expect(anchor.diagramIndex).toBe(0);
    expect(DIAGRAM.slice(anchor.span!.start, anchor.span!.end)).toMatch(/^```mermaid[\s\S]*```$/);
    expect(anchor.prefix).toBe('browser before ');
    expect(textOf(rev, anchor)).toBe('  cli[doc-review CLI] --> api[HTTP API]');
    expect(anchorLines(anchor, rev)).toEqual({ start: 5, end: 5 });
  });

  it('covers the whole block when the code lacks the label', () => {
    const { rev, anchor } = placeLabel(DIAGRAM, 'a label only drawn');
    expect(anchorLines(anchor, rev)).toEqual({ start: 3, end: 6 });
  });

  it('places nothing on a diagram the revision lacks', () => {
    const rev = revision(DIAGRAM);
    const selection = { quote: 'x', prefix: '', suffix: '', offset: 0, diagramIndex: 1 };
    expect(placeSelection(rev, selection)).toBeNull();
  });
});

describe('reanchor', () => {
  it('carries an anchor through unchanged text, step 1', () => {
    // The context now favours the first copy, so only step 1 keeps the second.
    const doc = 'A.\n\nfoo bar.\n\nB.\n\nfoo bar.';
    const from = place(doc, 'foo bar.', 1);
    const { next, anchor } = carry(from, 'B.\n\nfoo bar.\n\nA.\n\nfoo bar.');
    expect(anchor.status).toBe('placed');
    expect(anchor.range!.start).toBe(next.rendered.text.lastIndexOf('foo bar.'));
  });

  it('keeps the repeat it was on when step 1 carries it', () => {
    // The context now favours the second copy, so only step 1 keeps the first.
    const doc = 'A.\n\nfoo bar.\n\nB.\n\nfoo bar.';
    const from = place(doc, 'foo bar.', 0);
    const { next, anchor } = carry(from, 'X\n\nfoo bar.\n\nA.\n\nfoo bar.');
    expect(anchor.status).toBe('placed');
    expect(anchor.range!.start).toBe(next.rendered.text.indexOf('foo bar.'));
  });

  it('moves an anchor to the text the hint names, step 2', () => {
    const from = place(DOC, 'Results go to the store.');
    const edited = DOC.replace('Results go to the store.', 'Results go to **SQLite**.');
    const { next, anchor } = carry(from, edited, { hint: { quote: 'Results go to **SQLite**.' } });
    expect(anchor.status).toBe('moved');
    expect(textOf(next, anchor)).toBe('Results go to SQLite.');
  });

  it('orphans an anchor whose hint says its text was removed, even when the text remains', () => {
    const from = place(DOC, 'Results go to the store.');
    const { anchor } = carry(from, DOC.replace('# Probe', '# Probes'), { hint: 'removed' });
    // Step 1 still carries the untouched text before any hint applies.
    expect(anchor.status).toBe('placed');
    const edited = DOC.replace('Results go to the store.', 'Results go to the store. Twice.');
    expect(carry(from, edited, { hint: 'removed' }).anchor.status).toBe('orphaned');
  });

  it('falls through to the quote search when the hint names text the revision lacks', () => {
    const from = place(DOC, 'Results go');
    const edited = DOC.replace('Results go to the store.', 'Results go to the database.');
    const { next, anchor } = carry(from, edited, { hint: { quote: 'not there' } });
    expect(anchor.status).toBe('placed');
    expect(textOf(next, anchor)).toBe('Results go');
  });

  it('places an anchor whose line changed around its own words, step 3', () => {
    const from = place(DOC, 'every 30 seconds', 0);
    const edited = DOC.replace(
      'The probe runs every 30 seconds.',
      'Each probe runs every 30 seconds now.',
    );
    const { next, anchor } = carry(from, edited);
    expect(anchor.status).toBe('placed');
    expect(anchor.range!.start).toBe(next.rendered.text.indexOf('every 30 seconds'));
  });

  it('places an anchor whose paragraph was rewrapped, step 4', () => {
    const from = place(DOC, 'Results go to the store.');
    const { next, anchor } = carry(from, DOC.replace('Results go to', 'Results go\nto'));
    expect(anchor.status).toBe('placed');
    expect(textOf(next, anchor)).toBe('Results go\nto the store.');
  });

  it('moves an anchor to an approximate match near its old place, step 5', () => {
    const from = place(DOC, 'Results go to the store.');
    const { next, anchor } = carry(
      from,
      DOC.replace('Results go to the store.', 'Results go to the stores.'),
    );
    expect(anchor.status).toBe('moved');
    expect(textOf(next, anchor)).toMatch(/^Results go to the store/);
  });

  it('orphans an anchor that only approximately matches when step 5 is not allowed', () => {
    const from = place(DOC, 'Results go to the store.');
    const edited = DOC.replace('Results go to the store.', 'Results go to the stores.');
    expect(carry(from, edited, { approximate: false }).anchor.status).toBe('orphaned');
  });

  it('gives a short quote no approximate match', () => {
    const from = place(DOC, 'Results');
    const edited = DOC.replace('Results', 'Resulte');
    expect(carry(from, edited).anchor.status).toBe('orphaned');
  });

  it('orphans an anchor whose text is gone, step 6, and keeps its last quote', () => {
    const from = place(DOC, 'Results go to the store.');
    const { anchor } = carry(
      from,
      DOC.replace('Results go to the store.', 'Something else entirely.'),
    );
    expect(anchor).toMatchObject({ status: 'orphaned', range: null, span: null });
    expect(anchor.quote).toBe('Results go to the store.');
    expect(anchorLines(anchor, revision(DOC))).toBeNull();
  });
});

describe('reanchor in changed text', () => {
  it('never moves an anchor whose text changed to a copy in unchanged text', () => {
    const from = place(DOC, 'every 30 seconds', 0);
    const edited = DOC.replace('The probe runs every 30 seconds.', 'The probe runs hourly.');
    expect(carry(from, edited).anchor.status).toBe('orphaned');
  });

  it('never places a quote inside a longer word', () => {
    const from = place('Write to the store.\n\nMore.', 'store');
    const { anchor } = carry(from, 'Write to the stores.\n\nMore.', { approximate: false });
    expect(anchor.status).toBe('orphaned');
  });

  it('prefers the hinted text inside the changed lines over a better fitting copy elsewhere', () => {
    // The copy in unchanged text has the anchor's own context, and the edit
    // rewrites the lines around the anchor, so only `within` picks the changed one.
    const base = [
      '# Probe',
      'Alpha one.',
      'Results go to SQLite.',
      'Omega one.',
      'Alpha one.',
      'Results go to the store.',
      'Omega one.',
    ].join('\n\n');
    const from = place(base, 'Results go to the store.');
    const edited = base.replace(
      'Alpha one.\n\nResults go to the store.\n\nOmega one.',
      'Beta.\n\nResults go to SQLite.\n\nGamma.',
    );
    const { next, anchor } = carry(from, edited, { hint: { quote: 'Results go to SQLite.' } });
    expect(anchor.status).toBe('moved');
    expect(anchor.range!.start).toBe(next.rendered.text.lastIndexOf('Results go to SQLite.'));
  });

  it('finds the changed text across several changes of one document', () => {
    // The edit writes three separate changes, and the hint's quote appears
    // only in the last one. A copy in unchanged text has the anchor's own
    // context, so only `within`, which covers every written change, picks the
    // last change over it.
    const base = [
      'Intro.',
      'Keep one.',
      'First old.',
      'Keep two.',
      'Second old.',
      'Keep three.',
      'Alpha one.',
      'Results go to the store.',
      'Omega one.',
      'Keep four.',
      'Alpha one.',
      'Results go to SQLite.',
      'Omega one.',
    ].join('\n\n');
    const from = place(base, 'Results go to the store.');
    const edited = [
      'Intro.',
      'Keep one.',
      'First new.',
      'Keep two.',
      'Second new.',
      'Keep three.',
      'Beta.',
      'Results go to SQLite.',
      'Gamma.',
      'Keep four.',
      'Alpha one.',
      'Results go to SQLite.',
      'Omega one.',
    ].join('\n\n');
    const { next, anchor } = carry(from, edited, { hint: { quote: 'Results go to SQLite.' } });
    expect(anchor.status).toBe('moved');
    expect(anchor.range!.start).toBe(
      next.rendered.text.indexOf('Results go to SQLite.', next.rendered.text.indexOf('Beta.')),
    );
  });
});

describe('reanchor on a diagram', () => {
  it('carries the fenced block through unchanged text, step 1', () => {
    const from = placeLabel(DIAGRAM, 'HTTP API');
    const { next, anchor } = carry(from, `# Title\n\n${DIAGRAM}`);
    expect(anchor).toMatchObject({ status: 'placed', diagramIndex: 0, quote: 'HTTP API' });
    expect(anchorLines(anchor, next)).toEqual({ start: 7, end: 7 });
  });

  it('finds the label in a changed block, in the diagram nearest the old place', () => {
    const from = placeLabel(DIAGRAM, 'HTTP API');
    const edited = `\`\`\`mermaid\ngraph LR\n  x[HTTP API]\n\`\`\`\n\n${DIAGRAM.replace('graph LR', 'graph TD')}`;
    const { anchor } = carry(from, edited);
    expect(anchor).toMatchObject({ status: 'placed', diagramIndex: 1 });
  });

  it('moves the comment to the label a hint names', () => {
    const from = placeLabel(DIAGRAM, 'HTTP API');
    const edited = DIAGRAM.replace('HTTP API', 'REST API');
    const { anchor } = carry(from, edited, { hint: { quote: 'REST API' } });
    expect(anchor).toMatchObject({ status: 'moved', quote: 'REST API', prefix: 'browser before ' });
  });

  it('orphans the comment when its label changed without a hint', () => {
    const from = placeLabel(DIAGRAM, 'HTTP API');
    const { anchor } = carry(from, DIAGRAM.replace('HTTP API', 'HTTP APIs'));
    expect(anchor.status).toBe('orphaned');
  });
});

describe('anchorLines', () => {
  it('gives the lines of a quote with a source span', () => {
    const { rev, anchor } = place(DOC, 'Results go to the store.');
    expect(anchorLines(anchor, rev)).toEqual({ start: 5, end: 5 });
  });

  it('gives the lines of the innermost block for a quote without a source span', () => {
    // The footnote's number has no source span, and its list item sits inside
    // a list that covers three lines.
    const source = '- one\n- two[^1]\n- three\n\n[^1]: The note.';
    const rev = revision(source);
    const anchor = placeSelection(rev, select(rev, 'two1'));
    expect(anchor!.span).toBeNull();
    expect(anchorLines(anchor!, rev)).toEqual({ start: 2, end: 2 });
  });
});

describe('anchoring on an HTML revision', () => {
  function htmlRevision(source: string): RevisionText {
    return {
      source,
      rendered: htmlFormat.render(source).rendered,
      readQuote: htmlFormat.readQuote,
    };
  }

  it('places a selection whose quote only the HTML reading finds', () => {
    const rev = htmlRevision('<p>Costs <b>12%</b> *net* today.</p>');
    const anchor = placeSelection(rev, {
      quote: '<b>12%</b> *net*',
      prefix: '',
      suffix: '',
      offset: 0,
    });
    expect(anchor?.status).toBe('placed');
    expect(textOf(rev, anchor!)).toBe('12% *net*');
  });

  it('moves an anchor to the text a hint names, read as HTML', () => {
    const before = htmlRevision('<p>Costs are old.</p>');
    const anchor = placeSelection(before, select(before, 'Costs are old.'))!;
    const next = htmlRevision('<p>Costs <b>12%</b> *net* today.</p>');
    const moved = reanchor({ anchor, revision: before }, next, {
      approximate: false,
      hint: { quote: '<b>12%</b> *net*' },
    });
    expect(moved.status).toBe('moved');
    expect(textOf(next, moved)).toBe('12% *net*');
  });
});
