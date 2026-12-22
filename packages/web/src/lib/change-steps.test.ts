import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  changedParagraphs,
  paragraphPlaces,
  scrollToParagraph,
  stepParagraph,
} from './change-steps';

// Bars 100 pixels tall over a window 800 pixels tall. A step puts a
// paragraph one 20-pixel line below the bars, with its top at 120.
const VIEW = { line: 100, bottom: 800 };
const at = (...tops: number[]) => tops.map((top) => ({ top, margin: 20 }));

describe('stepParagraph from where the reader is reading', () => {
  // Paragraph 0 sits above the view, and paragraphs 1 and 2 below its top.
  const places = at(-400, 300, 1200);

  it('steps down to the first paragraph below the top of the view', () => {
    expect(stepParagraph({ ...VIEW, places }, 1)).toBe(1);
  });

  it('steps up to the last paragraph whose top the bars hide', () => {
    expect(stepParagraph({ ...VIEW, places }, -1)).toBe(0);
  });

  it('steps down past a paragraph within a line of where a step puts it', () => {
    expect(stepParagraph({ ...VIEW, places: at(-400, 135, 1200) }, 1)).toBe(2);
  });

  it('steps up past a paragraph whose top shows below the bars', () => {
    expect(stepParagraph({ ...VIEW, places: at(-400, 101, 1200) }, -1)).toBe(0);
  });

  it('steps up to a paragraph whose top the bars hide by two pixels, which moves it a line', () => {
    expect(stepParagraph({ ...VIEW, places: at(-400, 98, 1200) }, -1)).toBe(1);
  });

  it('wraps down to the first paragraph when none lies below the view', () => {
    expect(stepParagraph({ ...VIEW, places: at(-900, -400) }, 1)).toBe(0);
  });

  it('wraps up to the last paragraph when none lies above the view', () => {
    expect(stepParagraph({ ...VIEW, places: at(300, 1200) }, -1)).toBe(1);
  });

  it('starts from the view when the last step’s paragraph scrolled out of it', () => {
    expect(stepParagraph({ ...VIEW, places: at(-900, -400, 300), last: 0 }, 1)).toBe(2);
  });
});

describe('stepParagraph from the last step', () => {
  it('steps up past the last step’s paragraph after the reader scrolls it a little', () => {
    expect(stepParagraph({ ...VIEW, places: at(-400, 118, 1200), last: 1 }, -1)).toBe(0);
  });

  it('steps on from a paragraph near the end that sits below the top of the view', () => {
    expect(stepParagraph({ ...VIEW, places: at(-400, 500, 700), last: 1 }, 1)).toBe(2);
  });

  it('wraps from the last paragraph to the first', () => {
    expect(stepParagraph({ ...VIEW, places: at(-400, 120), last: 1 }, 1)).toBe(0);
  });
});

function article(html: string): HTMLElement {
  const container = document.createElement('article');
  container.innerHTML = html;
  document.body.append(container);
  return container;
}

/** The ids of each changed paragraph's blocks. */
const ids = (container: HTMLElement) =>
  changedParagraphs(container).map((paragraph) => paragraph.map((block) => block.id));

describe('changedParagraphs', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('lists a paragraph with several changes once', () => {
    const container = article(
      '<p id="a">One <ins data-diff-change="0">new</ins> word and <del data-diff-change="1">an old</del> one.</p>' +
        '<p id="b">Kept.</p>' +
        '<p id="c"><ins data-diff-change="2">Another</ins> change.</p>',
    );

    expect(ids(container)).toEqual([['a'], ['c']]);
  });

  it('lists each changed list item and table row', () => {
    const container = article(
      '<ul id="list"><li id="one"><ins data-diff-change="0">x</ins></li>' +
        '<li id="two"><ins data-diff-change="1">y</ins></li></ul>' +
        '<table id="table"><tbody><tr id="row"><td><ins data-diff-change="2">a</ins></td>' +
        '<td><ins data-diff-change="3">b</ins></td></tr></tbody></table>',
    );

    expect(ids(container)).toEqual([['one'], ['two'], ['row']]);
  });

  it('lists each paragraph that one change runs across', () => {
    const container = article(
      '<ul><li id="one">Ends <del data-diff-change="0">here.</del></li>' +
        '<li id="two"><ins data-diff-change="0">Whole new item.</ins></li>' +
        '<li id="three"><ins data-diff-change="0">Another</ins> item.</li></ul>',
    );

    expect(ids(container)).toEqual([['one'], ['two'], ['three']]);
  });

  it('lists a removed block as a paragraph of its own', () => {
    const container = article(
      '<p id="a"><ins data-diff-change="0">New</ins> text.</p>' +
        '<div id="gone" data-diff-removed="block" data-diff-change="1"><p>Old paragraph.</p></div>',
    );

    expect(ids(container)).toEqual([['a'], ['gone']]);
  });

  it('joins removed blocks with the added block that replaces them', () => {
    const container = article(
      '<div id="old1" data-diff-removed="block" data-diff-change="0"><h2>Follow-up</h2></div>' +
        '<div id="old2" data-diff-removed="block" data-diff-change="0"><p>Gone.</p></div>' +
        '<h2 id="new" data-diff-added="" data-diff-change="0">After the release</h2>' +
        '<p id="later"><ins data-diff-change="1">Later.</ins></p>',
    );

    expect(ids(container)).toEqual([['old1', 'old2', 'new'], ['later']]);
  });

  it('keeps a removed block apart from an edited paragraph after it', () => {
    const container = article(
      '<div id="gone" data-diff-removed="block" data-diff-change="0"><p>Old.</p></div>' +
        '<p id="kept">Kept <ins data-diff-change="0">and edited</ins>.</p>',
    );

    expect(ids(container)).toEqual([['gone'], ['kept']]);
  });

  it('puts a mark that no paragraph holds in its diff unit', () => {
    const container = article(
      '<div id="unit" data-diff-unit="">Text <ins data-diff-change="0">here</ins> and ' +
        '<ins data-diff-change="1">there</ins>.</div>',
    );

    expect(ids(container)).toEqual([['unit']]);
  });

  it('finds no paragraph in an article without marks', () => {
    expect(changedParagraphs(article('<p>Nothing changed.</p>'))).toEqual([]);
  });
});

describe('placing a changed paragraph below the bars', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  /** An article with two changed paragraphs, each with a 24-pixel line height. */
  function twoParagraphs(): HTMLElement {
    const container = article(
      '<p id="a" style="line-height: 24px"><ins data-diff-change="0">x</ins></p>' +
        '<p id="b" style="line-height: 24px"><ins data-diff-change="1">y</ins></p>',
    );
    const tops: Record<string, number> = { a: 300, b: 900 };
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      return new DOMRect(0, tops[this.id] ?? 0, 10, 10);
    });
    return container;
  }

  it('gives each paragraph’s top and one line as its margin', () => {
    expect(paragraphPlaces(changedParagraphs(twoParagraphs()))).toEqual([
      { top: 300, margin: 24 },
      { top: 900, margin: 24 },
    ]);
  });

  it('scrolls a paragraph to one line below the bars', () => {
    const container = twoParagraphs();
    const scrollBy = vi.fn();
    vi.stubGlobal('scrollBy', scrollBy);

    scrollToParagraph(changedParagraphs(container)[1], 100, 'auto');

    expect(scrollBy).toHaveBeenCalledWith({ top: 900 - 100 - 24, behavior: 'auto' });
    vi.unstubAllGlobals();
  });
});
