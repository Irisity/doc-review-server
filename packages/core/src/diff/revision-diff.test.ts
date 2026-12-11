import { describe, expect, it } from 'vitest';
import { htmlFormat } from '../html/plugin';
import { markdownFormat } from '../markdown/plugin';
import { diffRevisions, type RevisionDiff } from './revision-diff';

function diff(older: string, newer: string): RevisionDiff {
  return diffRevisions(
    { source: older, ...markdownFormat.render(older) },
    { source: newer, ...markdownFormat.render(newer) },
  );
}

/** The marks of a diff as text, so a test reads like the change it checks. */
function marks(result: RevisionDiff) {
  const { text } = result;
  return {
    inserted: result.inserted.map((m) => text.slice(m.start, m.end)),
    // Each removed text with the line of the newer text that it follows.
    deleted: result.deleted.map((m) => [text.slice(0, m.at).trimEnd().split('\n').at(-1), m.text]),
    added: result.addedUnits.map((m) => m.unit),
    removed: result.removedUnits.map((m) => [m.before, m.source]),
    changes: result.changes,
  };
}

describe('diffRevisions', () => {
  it('marks a changed word in place, with the removed word just before the new one', () => {
    const result = diff(
      '# Skills\n\nSkills skip their work here.\n',
      '# Skills\n\nSkills skip their writes here.\n',
    );
    expect(marks(result)).toMatchObject({
      inserted: ['writes'],
      deleted: [['Skills skip their', 'work']],
      changes: 1,
    });
    expect(result.deleted[0].at).toBe(result.inserted[0].start);
    expect(result.deleted[0].block).toBe(false);
  });

  it('shows no change for a paragraph that was only rewrapped', () => {
    expect(marks(diff('One line\nwraps here.\n', 'One line wraps\nhere.\n'))).toEqual({
      inserted: [],
      deleted: [],
      added: [],
      removed: [],
      changes: 0,
    });
  });

  it('shows no change between two equal revisions', () => {
    expect(diff('# Same\n\nText.\n', '# Same\n\nText.\n').changes).toBe(0);
  });

  it('marks a new paragraph as an added block', () => {
    expect(marks(diff('A.\n\nC.\n', 'A.\n\nB is new.\n\nC.\n'))).toMatchObject({
      inserted: [],
      added: [1],
      removed: [],
      changes: 1,
    });
  });

  it('shows a removed paragraph before the block that followed it, with its source', () => {
    expect(marks(diff('A.\n\nB *went*.\n\nC.\n', 'A.\n\nC.\n'))).toMatchObject({
      added: [],
      removed: [[1, 'B *went*.']],
      changes: 1,
    });
  });

  it('shows a removed last paragraph after the last block', () => {
    expect(marks(diff('A.\n\nB.\n', 'A.\n')).removed).toEqual([[1, 'B.']]);
  });

  it('marks the text of a new list item', () => {
    expect(marks(diff('- one\n- two\n', '- one\n- two\n- three\n'))).toMatchObject({
      inserted: ['three'],
      added: [],
      removed: [],
    });
  });

  it('shows a removed list item on a line of its own, after the item before it', () => {
    const result = diff('- one\n- two\n- three\n', '- one\n- three\n');
    expect(marks(result).deleted).toEqual([['one', 'two']]);
    expect(result.deleted[0].block).toBe(true);
  });

  it('keeps words removed from the end of a paragraph in that paragraph', () => {
    expect(
      marks(diff('Intro.\n\nFoo bar baz.\n\nEnd.\n', 'Intro.\n\nFoo bar.\n\nEnd.\n')),
    ).toMatchObject({
      deleted: [['Foo bar', ' baz']],
    });
  });

  it('marks the lines that changed inside a code block', () => {
    const result = diff('```js\nx = 1\ny = 2\n```\n', '```js\nx = 1\ny = 3\nz = 4\n```\n');
    expect(marks(result)).toMatchObject({
      inserted: ['y = 3', 'z = 4'],
      deleted: [['x = 1', 'y = 2\n']],
      added: [],
      removed: [],
    });
  });

  it('shows a table that gained a column as a removed and an added table', () => {
    const older = '| a | b |\n| - | - |\n| 1 | 2 |\n';
    expect(marks(diff(older, '| a | b | c |\n| - | - | - |\n| 1 | 2 | 3 |\n'))).toMatchObject({
      inserted: [],
      deleted: [],
      added: [0],
      removed: [[0, older.trimEnd()]],
      changes: 1,
    });
  });

  it('marks the changed words of a table that kept its columns', () => {
    expect(
      marks(diff('| a | b |\n| - | - |\n| 1 | 2 |\n', '| a | b |\n| - | - |\n| 1 | 5 |\n')),
    ).toMatchObject({ inserted: ['5'], added: [], removed: [] });
  });

  it('shows a paragraph that became a heading as a removed and an added block', () => {
    expect(marks(diff('Intro\n', '## Intro\n'))).toMatchObject({
      inserted: [],
      added: [0],
      removed: [[0, 'Intro']],
    });
  });

  it('shows a changed diagram as a removed and an added block', () => {
    const older = '```mermaid\ngraph TD; A-->B\n```\n';
    expect(marks(diff(older, '```mermaid\ngraph TD; A-->C\n```\n'))).toMatchObject({
      inserted: [],
      added: [0],
      removed: [[0, older.trimEnd()]],
    });
  });

  it('counts changes with unchanged words between them as separate changes', () => {
    const result = diff(
      '# Title\n\nFirst paragraph.\n\nSecond paragraph.\n',
      '# New Title\n\nFirst paragraph.\n\nSecond part.\n',
    );
    expect(result.changes).toBe(2);
    expect(result.inserted.map((m) => m.change)).toEqual([0, 1]);
  });

  it('counts a removed and an added block in the same place as one change', () => {
    expect(diff('Intro\n', '## Intro\n').changes).toBe(1);
  });

  it('marks the words of frontmatter that changed', () => {
    expect(
      marks(diff('---\ntitle: old\n---\n\nText.\n', '---\ntitle: new\n---\n\nText.\n')),
    ).toMatchObject({
      inserted: ['new'],
      added: [],
      removed: [],
    });
  });

  it('shows the rest of a document that an unclosed code fence swallowed as replaced', () => {
    const result = diff('Intro.\n\nMore.\n', 'Intro.\n\n```\nMore.\n');
    expect(marks(result)).toMatchObject({ added: [1], removed: [[1, 'More.']] });
  });
});

function htmlDiff(older: string, newer: string): RevisionDiff {
  return diffRevisions(
    { source: older, ...htmlFormat.render(older) },
    { source: newer, ...htmlFormat.render(newer) },
  );
}

describe('diffRevisions on HTML documents', () => {
  it('shows removed units that sit in different elements as separate runs', () => {
    const result = htmlDiff(
      '<p>zero</p><ul><li>beta two</li></ul><p>gamma three</p><p>delta four</p>',
      '<p>zero</p><p>delta four</p>',
    );
    expect(result.removedUnits.map((run) => run.source)).toEqual([
      '<li>beta two</li>',
      '<p>gamma three</p>',
    ]);
    expect(result.removedUnits.map((run) => run.context?.length)).toEqual([3, 2]);
  });

  it('keeps the removed rows of one table in one run', () => {
    const result = htmlDiff(
      '<p>zero</p><table><tr><td>one</td></tr><tr><td>two</td></tr></table><p>end</p>',
      '<p>zero</p><p>end</p>',
    );
    expect(result.removedUnits).toHaveLength(1);
    expect(result.removedUnits[0].source).toBe('<tr><td>one</td></tr><tr><td>two</td></tr>');
    expect(result.removedUnits[0].context).toHaveLength(4);
  });

  it('keeps the start tags of the holders apart, even when an attribute holds a "<"', () => {
    const result = htmlDiff(
      '<section title="a<b"><p>keep</p><p>gone</p></section>',
      '<section title="a<b"><p>keep</p></section>',
    );
    expect(result.removedUnits[0].context).toHaveLength(3);
    expect(result.removedUnits[0].context?.[2]).toBe('<section title="a<b">');
  });

  it('places a removed last row beside the remaining row, and a removed paragraph after the table', () => {
    const row = htmlDiff(
      '<table><tr><td>one</td></tr><tr><td>two</td></tr></table><p>end</p>',
      '<table><tr><td>one</td></tr></table><p>end</p>',
    );
    expect(row.removedUnits[0].placement).toEqual({ unit: 0, side: 'after', shared: 4, climb: 0 });
    const paragraph = htmlDiff(
      '<table><tr><td>one</td></tr></table><p>end</p>',
      '<table><tr><td>one</td></tr></table>',
    );
    expect(paragraph.removedUnits[0].placement).toEqual({
      unit: 0,
      side: 'after',
      shared: 2,
      climb: 2,
    });
  });

  it('places the removed last row of a table after the row above it, not in the next table', () => {
    const result = htmlDiff(
      '<table>\n<tr><td>a</td></tr>\n<tr><td>b</td></tr>\n</table>\n<table>\n<tr><td>c</td></tr>\n</table>',
      '<table>\n<tr><td>a</td></tr>\n</table>\n<table>\n<tr><td>c</td></tr>\n</table>',
    );
    expect(result.removedUnits).toHaveLength(1);
    expect(result.removedUnits[0].placement).toMatchObject({ unit: 0, side: 'after', climb: 0 });
  });

  it('counts the html and body start tags as shared when the body attributes differ', () => {
    const result = htmlDiff(
      '<body class="a"><table><tr><td>a</td></tr><tr><td>b</td></tr></table><p>after</p></body>',
      '<body class="b"><table><tr><td>a</td></tr></table><p>after</p></body>',
    );
    expect(result.removedUnits[0].placement).toEqual({
      unit: 0,
      side: 'after',
      shared: 4,
      climb: 0,
    });
  });

  it('places a whole removed table before the next paragraph', () => {
    const result = htmlDiff('<table><tr><td>one</td></tr></table><p>end</p>', '<p>end</p>');
    expect(result.removedUnits[0].placement).toEqual({
      unit: 0,
      side: 'before',
      shared: 2,
      climb: 0,
    });
  });

  it('keeps words removed at the end of a unit with that unit', () => {
    const result = htmlDiff('<p>One extra</p><p>Two</p>', '<p>One</p><p>Two</p>');
    expect(result.deleted.map((mark) => [mark.text, mark.atUnitEnd])).toEqual([[' extra', true]]);
  });

  it('shows an unchanged inline SVG as unchanged when another unit on its line changed', () => {
    const result = htmlDiff(
      '<p>one two</p><svg id="s"><path d="M0 0"/></svg>',
      '<p>one three</p><svg id="s"><path d="M0 0"/></svg>',
    );
    expect(result.inserted).toHaveLength(1);
    expect(result.addedUnits).toEqual([]);
    expect(result.removedUnits).toEqual([]);
  });

  it('still shows a changed inline SVG as removed and added', () => {
    const result = htmlDiff(
      '<p>one two</p><svg id="s"><path d="M0 0"/></svg>',
      '<p>one three</p><svg id="s"><path d="M1 1"/></svg>',
    );
    expect(result.addedUnits).toHaveLength(1);
    expect(result.removedUnits).toHaveLength(1);
  });
});
