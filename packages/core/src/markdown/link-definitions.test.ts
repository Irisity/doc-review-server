import { describe, expect, it } from 'vitest';
import type { SourceSpan } from '../format';
import { markdownRunSource } from './link-definitions';

/** The span of the first occurrence of `text` in `document`. */
function spanOf(document: string, text: string): SourceSpan {
  const start = document.indexOf(text);
  return { start, end: start + text.length };
}

describe('markdownRunSource', () => {
  it('gives a run a definition from elsewhere in the document', () => {
    const document = 'Kept.\n\n![Chart][chart]\n\n[chart]: chart.png\n';

    const source = markdownRunSource(document)(spanOf(document, '![Chart][chart]'));

    expect(source).toBe('![Chart][chart]\n\n[chart]: chart.png');
  });

  it('does not add a line of a fenced code block that looks like a definition', () => {
    const document = '```\n[x]: https://example.com\n```\n\nText.\n';

    const source = markdownRunSource(document)(spanOf(document, 'Text.'));

    expect(source).toBe('Text.');
  });

  it('does not add a footnote definition', () => {
    const document = 'Text[^1].\n\n[^1]: note\n';

    const source = markdownRunSource(document)(spanOf(document, 'Text[^1].'));

    expect(source).toBe('Text[^1].');
  });

  it('does not repeat a definition inside the run', () => {
    const document = '![Chart][chart]\n\n[chart]: chart.png\n\nOther.\n';

    const source = markdownRunSource(document)({
      start: 0,
      end: document.indexOf('\n\nOther.'),
    });

    expect(source).toBe('![Chart][chart]\n\n[chart]: chart.png');
  });

  it('puts definitions before the run ahead of it and those after it behind it', () => {
    const document = '[a]: a.png\n\n![A][a] ![B][b]\n\n[b]: b.png\n';

    const source = markdownRunSource(document)(spanOf(document, '![A][a] ![B][b]'));

    expect(source).toBe('[a]: a.png\n\n![A][a] ![B][b]\n\n[b]: b.png');
  });

  it('adds no definition after a fence that the document never closes', () => {
    const document = '[x]: a.png\n\n```\ncode\n';

    const source = markdownRunSource(document)(spanOf(document, '```\ncode\n'));

    expect(source).toBe('[x]: a.png\n\n```\ncode\n');
    expect(source.endsWith('code\n')).toBe(true);
  });

  it('gives front matter its later definition after it, so it still parses as front matter', () => {
    const document = '---\ntitle: x\n---\n\nText.\n\n[x]: a.png\n';

    const source = markdownRunSource(document)(spanOf(document, '---\ntitle: x\n---'));

    expect(source).toBe('---\ntitle: x\n---\n\n[x]: a.png');
  });

  it('drops the block quote markers from the later lines of a definition in a quote', () => {
    const document = '> [x]:\n> chart.png\n\n![X][x]\n';

    const source = markdownRunSource(document)(spanOf(document, '![X][x]'));

    expect(source).toBe('[x]:\nchart.png\n\n![X][x]');
  });

  it('counts offsets after a leading byte-order mark', () => {
    const document = '﻿![A][a]\n\n[a]: a.png\n';

    const source = markdownRunSource(document)(spanOf(document, '![A][a]'));

    expect(source).toBe('![A][a]\n\n[a]: a.png');
  });
});
