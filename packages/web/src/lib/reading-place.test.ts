import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { placeOffset, readingPlace, scrollToPlace, type ReadingPlace } from './reading-place';

const OLD = 'One.\n\nTwo.\n\nThree.\n';

function page(html: string): HTMLElement {
  const container = document.createElement('article');
  container.innerHTML = html;
  document.body.append(container);
  return container;
}

/**
 * Lays out each element whose \`id\` the map names at the top it gives, 20
 * pixels tall unless the map gives a height too. The page scrolls by moving
 * every element up.
 */
function layOut(tops: Record<string, number | [top: number, height: number]>) {
  let scrolled = 0;
  const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: Element,
  ) {
    const box = tops[this.id];
    if (box === undefined) return new DOMRect();
    const [top, height] = typeof box === 'number' ? [box, 20] : box;
    return new DOMRect(0, top - scrolled, 100, height);
  });
  const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation((options) => {
    scrolled += (options as ScrollToOptions).top ?? 0;
  });
  return { rect, scrollBy };
}

let layout: ReturnType<typeof layOut> | null = null;

beforeEach(() => {
  layout = null;
});

afterEach(() => {
  layout?.rect.mockRestore();
  layout?.scrollBy.mockRestore();
  document.body.innerHTML = '';
});

describe('placeOffset', () => {
  const place = (offset: number): ReadingPlace => ({ source: OLD, offset, inset: 0 });

  it('keeps the offset when the text did not change', () => {
    expect(placeOffset(place(6), OLD)).toBe(6);
  });

  it('moves a kept block by the text added above it', () => {
    const newer = 'One.\n\nAdded.\n\nTwo.\n\nThree.\n';

    expect(placeOffset(place(OLD.indexOf('Two.')), newer)).toBe(newer.indexOf('Two.'));
  });

  it('moves a kept block by the text removed above it', () => {
    const newer = 'Two.\n\nThree.\n';

    expect(placeOffset(place(OLD.indexOf('Three.')), newer)).toBe(newer.indexOf('Three.'));
  });

  it('keeps a block whose change lies below it', () => {
    const newer = 'One.\n\nTwo.\n\nThree, rewritten.\n';

    expect(placeOffset(place(OLD.indexOf('Two.')), newer)).toBe(OLD.indexOf('Two.'));
  });

  it('goes to the text that replaced a changed block', () => {
    const newer = 'One.\n\nA longer first line.\n\nTwo, rewritten.\n\nThree.\n';

    expect(placeOffset(place(OLD.indexOf('Two.')), newer)).toBe(
      newer.indexOf('A longer first line.'),
    );
  });

  it('goes to where a removed block was', () => {
    const newer = 'One.\n\nThree.\n';

    const offset = placeOffset(place(OLD.indexOf('Two.')), newer);

    // The line diff may take the blank line before or after the block with it.
    expect([newer.indexOf('\nThree.'), newer.indexOf('Three.')]).toContain(offset);
  });
});

describe('readingPlace', () => {
  it('takes the innermost block that the bars cut', () => {
    const container = page(
      '<p id="intro" data-src-start="0">One.</p>' +
        '<ul id="list" data-src-start="6"><li id="first" data-src-start="6">A</li>' +
        '<li id="second" data-src-start="10">B</li></ul>' +
        '<p id="after" data-src-start="20">After.</p>',
    );
    layout = layOut({ intro: -100, list: [-50, 120], first: -50, second: 45, after: 80 });

    expect(readingPlace(container, OLD, 40)).toEqual({ source: OLD, offset: 10, inset: 5 });
  });

  it('takes a block that the bars cover in part, with a negative inset', () => {
    const container = page(
      '<p id="intro" data-src-start="0">One.</p><p id="two" data-src-start="6">Two.</p>' +
        '<p id="three" data-src-start="12">Three.</p>',
    );
    layout = layOut({ intro: 0, two: 30, three: 60 });

    expect(readingPlace(container, OLD, 40)).toEqual({ source: OLD, offset: 6, inset: -10 });
  });

  it('skips a block of removed text, which belongs to the older revision', () => {
    const container = page(
      '<div data-diff-removed="block"><p id="gone" data-src-start="0">Old.</p></div>' +
        '<p id="two" data-src-start="6">Two.</p>',
    );
    layout = layOut({ gone: 50, two: 80 });

    expect(readingPlace(container, OLD, 40)?.offset).toBe(6);
  });

  it('finds no place in an article without blocks below the bars', () => {
    const container = page('<p id="intro" data-src-start="0">One.</p>');
    layout = layOut({ intro: 0 });

    expect(readingPlace(container, OLD, 40)).toBeNull();
  });
});

describe('scrollToPlace', () => {
  it('scrolls the place to the inset it had below the bars', () => {
    const newer = 'One.\n\nAdded.\n\nTwo.\n\nThree.\n';
    const container = page(
      '<p id="intro" data-src-start="0">One.</p>' +
        `<p id="added" data-src-start="6">Added.</p>` +
        `<p id="two" data-src-start="${newer.indexOf('Two.')}">Two.</p>`,
    );
    layout = layOut({ intro: 0, added: 30, two: 300 });

    const scrolled = scrollToPlace(
      container,
      newer,
      { source: OLD, offset: OLD.indexOf('Two.'), inset: -10 },
      40,
    );

    expect(scrolled).toBe(true);
    expect(layout.scrollBy).toHaveBeenCalledWith({ top: 270 });
    expect(container.querySelector('#two')?.getBoundingClientRect().top).toBe(30);
  });

  it('scrolls to the block that holds an offset inside it', () => {
    const container = page(
      '<p id="intro" data-src-start="0">One.</p><p id="two" data-src-start="6">Two.</p>',
    );
    layout = layOut({ intro: 0, two: 100 });

    scrollToPlace(container, OLD, { source: OLD, offset: 8, inset: 0 }, 0);

    expect(layout.scrollBy).toHaveBeenCalledWith({ top: 100 });
  });

  it('scrolls nothing in an article without blocks', () => {
    const container = page('<p>No positions.</p>');
    layout = layOut({});

    expect(scrollToPlace(container, OLD, { source: OLD, offset: 0, inset: 0 }, 0)).toBe(false);
    expect(layout.scrollBy).not.toHaveBeenCalled();
  });
});
