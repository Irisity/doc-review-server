import { describe, expect, it } from 'vitest';
import { markdownFormat } from './plugin';

const SOURCE = [
  '---',
  'title: x',
  '---',
  '',
  '# Head',
  '',
  'A paragraph.',
  '',
  '- one',
  '- two',
  '',
  '| a | b |',
  '| - | - |',
  '| 1 | 2 |',
  '',
  '```js',
  'code',
  '```',
  '',
  '<!-- a note -->',
  '',
  '```mermaid',
  'graph TD; A-->B',
  '```',
  '',
].join('\n');

describe('markdownDiffUnits', () => {
  const { rendered, units } = markdownFormat.render(SOURCE);

  it('gives one unit per top-level block, with its kind and how the diff compares it', () => {
    expect(units.map((u) => [u.kind, u.compare])).toEqual([
      ['frontmatter', 'words'],
      ['h1', 'words'],
      ['p', 'words'],
      ['ul', 'words'],
      ['table:2', 'words'],
      ['code', 'lines'],
      ['html-comment', 'words'],
      ['diagram', 'whole'],
    ]);
  });

  it("gives each unit the block's text in the rendered text", () => {
    expect(units.map((u) => rendered.text.slice(u.start, u.end).trim())).toEqual([
      'title: x',
      'Head',
      'A paragraph.',
      'one\ntwo',
      'a\nb\n\n\n\n\n1\n2',
      'code',
      'a note',
      'graph TD; A-->B',
    ]);
  });

  it("gives each unit the block's whole source, a table and frontmatter included", () => {
    expect(units.map((u) => SOURCE.slice(u.span.start, u.span.end))).toEqual([
      '---\ntitle: x\n---',
      '# Head',
      'A paragraph.',
      '- one\n- two',
      '| a | b |\n| - | - |\n| 1 | 2 |',
      '```js\ncode\n```',
      '<!-- a note -->',
      '```mermaid\ngraph TD; A-->B\n```',
    ]);
  });

  it('counts a byte-order mark in the source spans', () => {
    const source = '﻿# Head\n\nText.\n';
    const { units: withMark } = markdownFormat.render(source);
    expect(withMark.map((u) => source.slice(u.span.start, u.span.end))).toEqual([
      '# Head',
      'Text.',
    ]);
  });
});
