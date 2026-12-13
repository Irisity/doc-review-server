import { describe, expect, it } from 'vitest';
import {
  DIFF_ADDED_ATTRIBUTE,
  DIFF_CHANGE_ATTRIBUTE,
  paintDiffBlocks,
  paintDiffText,
} from './diff-marks';
import { pageDiff, renderRevision } from './render-revision';
import type { PageDiff } from './diff-marks';
import { DIFF_REMOVED_ATTRIBUTE, getVisibleTextContent } from './visible-text';

/** Paint the diff of two revisions of the document at `path` on a page that holds the newer one. */
function paint(older: string, newer: string, path = 'notes.md') {
  const newerPage = renderRevision(newer, path);
  const diff = pageDiff(renderRevision(older, path), newerPage, path);
  const container = document.createElement('div');
  container.innerHTML = newerPage.html;
  const text = paintDiffText(container, diff);
  const blocks = paintDiffBlocks(container, diff);
  return { container, painted: text && blocks, newerText: newerPage.rendered.rendered.text };
}

function texts(container: HTMLElement, selector: string): string[] {
  return Array.from(container.querySelectorAll(selector), (el) => el.textContent ?? '');
}

describe('paintDiffText and paintDiffBlocks', () => {
  it('strikes the removed word through where it was, and marks the added one', () => {
    const { container, painted } = paint('The cat sat down.\n', 'The dog sat down.\n');

    expect(painted).toBe(true);
    expect(container.querySelector('p')?.innerHTML).toBe(
      `The <del ${DIFF_REMOVED_ATTRIBUTE}="" ${DIFF_CHANGE_ATTRIBUTE}="0">cat</del>` +
        `<ins ${DIFF_CHANGE_ATTRIBUTE}="0">dog</ins> sat down.`,
    );
  });

  it("leaves the page's text equal to the newer revision's text", () => {
    const { container, newerText } = paint(
      '# Plan\n\nWe ship on Monday.\n\nOld closing words.\n',
      '# Plan\n\nWe ship on Friday after review.\n\nNew paragraph.\n',
    );

    expect(getVisibleTextContent(container)).toBe(newerText);
  });

  it('marks an added paragraph as an added block', () => {
    const { container } = paint('First.\n', 'First.\n\nSecond.\n');

    expect(texts(container, `[${DIFF_ADDED_ATTRIBUTE}]`)).toEqual(['Second.']);
  });

  it('puts a removed paragraph back before the block that followed it', () => {
    const { container } = paint('First.\n\nGone.\n\nLast.\n', 'First.\n\nLast.\n');

    const removed = container.querySelector(`[${DIFF_REMOVED_ATTRIBUTE}="block"]`);
    expect(removed?.textContent).toBe('Gone.');
    expect(removed?.nextElementSibling?.textContent).toBe('Last.');
    expect(removed?.querySelector('[data-src-start]')).toBeNull();
  });

  it('numbers separate changes in reading order', () => {
    const { container } = paint(
      'One alpha.\n\nTwo.\n\nThree beta.\n',
      'One gamma.\n\nTwo.\n\nThree delta.\n',
    );

    const changes = Array.from(container.querySelectorAll(`ins[${DIFF_CHANGE_ATTRIBUTE}]`), (el) =>
      el.getAttribute(DIFF_CHANGE_ATTRIBUTE),
    );
    expect(changes).toEqual(['0', '1']);
  });

  it('marks nothing when the page does not hold the revision the diff was made for', () => {
    const newerPage = renderRevision('The dog sat.\n', 'notes.md');
    const diff = pageDiff(renderRevision('The cat sat.\n', 'notes.md'), newerPage, 'notes.md');
    const container = document.createElement('div');
    container.innerHTML = '<p>Something else.</p>';

    expect(paintDiffText(container, diff)).toBe(false);
    expect(container.innerHTML).toBe('<p>Something else.</p>');
  });

  it('marks no block when the page has another number of blocks', () => {
    const newerPage = renderRevision('First.\n\nSecond.\n', 'notes.md');
    const diff = pageDiff(renderRevision('First.\n', 'notes.md'), newerPage, 'notes.md');
    const container = document.createElement('div');
    container.innerHTML = '<p>First.</p>';

    expect(paintDiffBlocks(container, diff)).toBe(false);
    expect(container.querySelector(`[${DIFF_ADDED_ATTRIBUTE}]`)).toBeNull();
  });
});

describe('paintDiffBlocks on an HTML document', () => {
  const table = (rows: string) =>
    `<html><body><section><h2>Costs</h2><table class="t"><tbody>${rows}</tbody></table></section></body></html>`;

  it('marks an added table row, which is one unit of an HTML document', () => {
    const { container, painted } = paint(
      table('<tr><td>Fuel</td><td>1</td></tr>'),
      table('<tr><td>Fuel</td><td>1</td></tr><tr><td>Driver</td><td>3</td></tr>'),
      'report.html',
    );

    expect(painted).toBe(true);
    expect(texts(container, `[${DIFF_ADDED_ATTRIBUTE}]`)).toEqual(['Driver3']);
  });

  it('puts a removed row back as a row of its table, before the row that followed it', () => {
    const { container, newerText } = paint(
      table(
        '<tr><td>Fuel</td><td>1</td></tr><tr><td>Gone</td><td>2</td></tr><tr><td>Last</td><td>3</td></tr>',
      ),
      table('<tr><td>Fuel</td><td>1</td></tr><tr><td>Last</td><td>3</td></tr>'),
      'report.html',
    );

    const removed = container.querySelector(`[${DIFF_REMOVED_ATTRIBUTE}="block"]`);
    expect(removed?.tagName).toBe('TR');
    expect(removed?.textContent).toBe('Gone2');
    expect(removed?.parentElement?.tagName).toBe('TBODY');
    expect(removed?.nextElementSibling?.textContent).toBe('Last3');
    expect(removed?.hasAttribute('data-diff-unit')).toBe(false);
    expect(getVisibleTextContent(container)).toBe(newerText);
  });

  const page = (body: string) => `<html><body>${body}</body></html>`;
  const removedBlocks = (container: HTMLElement) =>
    Array.from(container.querySelectorAll(`[${DIFF_REMOVED_ATTRIBUTE}="block"]`));

  it('puts a removed last row after the remaining row, inside its table, when a paragraph follows', () => {
    const { container } = paint(
      page('<table><tbody><tr><td>one</td></tr><tr><td>two</td></tr></tbody></table><p>end</p>'),
      page('<table><tbody><tr><td>one</td></tr></tbody></table><p>end</p>'),
      'report.html',
    );

    const [removed] = removedBlocks(container);
    expect(removed.tagName).toBe('TR');
    expect(removed.parentElement?.tagName).toBe('TBODY');
    expect(removed.previousElementSibling?.textContent).toBe('one');
    expect(removed.nextElementSibling).toBeNull();
  });

  it('keeps several removed runs that go after the same element in their order', () => {
    const { container } = paint(
      page('<p>A</p><p>B</p><ul><li>C</li></ul>'),
      page('<p>A</p>'),
      'report.html',
    );

    const [paragraph, list] = removedBlocks(container);
    expect(paragraph.tagName).toBe('P');
    expect(paragraph.textContent).toBe('B');
    expect(list.tagName).toBe('UL');
    expect(list.textContent).toBe('C');
    expect(paragraph.previousElementSibling?.textContent).toBe('A');
    expect(list.previousElementSibling).toBe(paragraph);
  });

  it('puts a removed last row inside its table, and keeps the next table to its own rows', () => {
    const { container } = paint(
      page(
        '<table><tbody><tr><td>a</td></tr><tr><td>b</td></tr></tbody></table><table><tbody><tr><td>c</td></tr></tbody></table>',
      ),
      page(
        '<table><tbody><tr><td>a</td></tr></tbody></table><table><tbody><tr><td>c</td></tr></tbody></table>',
      ),
      'report.html',
    );

    const [removed] = removedBlocks(container);
    expect(removed.tagName).toBe('TR');
    expect(removed.previousElementSibling?.textContent).toBe('a');
    const [first, second] = Array.from(container.querySelectorAll('table'));
    expect(first.contains(removed)).toBe(true);
    expect(second.textContent).toBe('c');
  });

  it('puts a removed last list item at the end of its list, and a removed paragraph after the list', () => {
    const { container } = paint(
      page('<ul><li>alpha one</li><li>beta two</li></ul><p>gamma three</p>'),
      page('<ul><li>alpha one</li></ul>'),
      'report.html',
    );

    const [item, paragraph] = removedBlocks(container);
    expect(item.tagName).toBe('LI');
    expect(item.parentElement?.tagName).toBe('UL');
    expect(item.previousElementSibling?.textContent).toBe('alpha one');
    expect(paragraph.tagName).toBe('P');
    expect(paragraph.parentElement).toBe(item.parentElement?.parentElement);
    expect(paragraph.previousElementSibling).toBe(item.parentElement);
  });

  it('puts a whole removed table back as one table, before the next paragraph', () => {
    const { container } = paint(
      page('<table><tbody><tr><td>one</td></tr><tr><td>two</td></tr></tbody></table><p>end</p>'),
      page('<p>end</p>'),
      'report.html',
    );

    const removed = removedBlocks(container);
    expect(removed).toHaveLength(1);
    expect(removed[0].tagName).toBe('TABLE');
    expect(removed[0].querySelectorAll('tr')).toHaveLength(2);
    expect(removed[0].nextElementSibling?.textContent).toBe('end');
  });

  it('puts the removed item of an element whose attribute holds a "<" back in its list', () => {
    const { container } = paint(
      page('<section title="a<b"><ul><li>keep</li><li>gone</li></ul></section>'),
      page('<section title="a<b"><ul><li>keep</li></ul></section>'),
      'report.html',
    );

    const [removed] = removedBlocks(container);
    expect(removed.tagName).toBe('LI');
    expect(removed.textContent).toBe('gone');
    expect(removed.parentElement?.tagName).toBe('UL');
  });

  it('puts a removed last paragraph after the last unit', () => {
    const { container } = paint(page('<p>One</p><p>Two</p>'), page('<p>One</p>'), 'report.html');

    const [removed] = removedBlocks(container);
    expect(removed.textContent).toBe('Two');
    expect(removed.previousElementSibling?.textContent).toBe('One');
    expect(removed.nextElementSibling).toBeNull();
  });

  it('shows a run that renders to bare text in a span with the removed mark', () => {
    const container = document.createElement('div');
    container.innerHTML = '<p data-diff-unit="">Kept</p>';
    const diff: PageDiff = {
      unitCount: 1,
      removedHtml: ['Loose words'],
      diff: {
        text: 'Kept',
        changes: 1,
        inserted: [],
        deleted: [],
        addedUnits: [],
        removedUnits: [
          { before: 1, source: '', span: { start: 0, end: 0 }, text: '', context: [], change: 0 },
        ],
      },
    };

    expect(paintDiffBlocks(container, diff)).toBe(true);
    const span = container.querySelector(`span[${DIFF_REMOVED_ATTRIBUTE}="block"]`);
    expect(span?.textContent).toBe('Loose words');
    expect(span?.previousElementSibling?.textContent).toBe('Kept');
  });

  it('keeps words removed from the end of a paragraph in that paragraph', () => {
    const { container } = paint(
      page('<p>One extra</p><p>Two</p>'),
      page('<p>One</p><p>Two</p>'),
      'report.html',
    );

    const [first, second] = Array.from(container.querySelectorAll('p'));
    expect(first.querySelector('del')?.textContent).toBe(' extra');
    expect(second.querySelector('del')).toBeNull();
  });

  it('gives a removed drawing its own markers, so the newer drawing does not change it', () => {
    const drawing = (id: string, path: string) =>
      `<svg id="${id}"><defs><marker id="arrow" refX="9"><path d="${path}"></path></marker></defs>` +
      '<line x1="0" y1="0" x2="5" y2="5" marker-end="url(#arrow)"></line></svg>';
    const { container } = paint(
      page(`<p>Map</p>${drawing('one', 'M0 0')}`),
      page(`<p>Map</p>${drawing('two', 'M1 1')}`),
      'report.html',
    );

    const [removed] = removedBlocks(container);
    const line = removed.querySelector('line');
    expect(line?.getAttribute('marker-end')).toBe('url(#diff-removed-0-user-content-arrow)');
    expect(removed.querySelector('#diff-removed-0-user-content-arrow')).not.toBeNull();
    expect(container.querySelectorAll('[id="user-content-arrow"]')).toHaveLength(1);
  });
});
