import { describe, expect, it } from 'vitest';
import {
  DIFF_ADDED_ATTRIBUTE,
  DIFF_CHANGE_ATTRIBUTE,
  paintDiffBlocks,
  paintDiffText,
} from './diff-marks';
import { pageDiff, renderRevision } from './render-revision';
import { DIFF_REMOVED_ATTRIBUTE, getVisibleTextContent } from './visible-text';

/** Paint the diff of two revisions on a page that holds the newer one. */
function paint(older: string, newer: string) {
  const newerPage = renderRevision(newer, 'notes.md');
  const diff = pageDiff(renderRevision(older, 'notes.md'), newerPage, 'notes.md');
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
