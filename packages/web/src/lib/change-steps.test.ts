import { afterEach, describe, expect, it, vi } from 'vitest';
import { changeTops, stepChange } from './change-steps';

// Bars 100 pixels tall over a window 800 pixels tall.
const VIEW = { line: 100, bottom: 800 };

describe('stepChange from where the reader is reading', () => {
  // Change 0 sits above the view, and changes 1 and 2 below its top.
  const tops = [-400, 300, 1200];

  it('steps down to the first change below the top of the view', () => {
    expect(stepChange({ ...VIEW, tops }, 3, 1)).toBe(1);
  });

  it('steps up to the last change above the top of the view', () => {
    expect(stepChange({ ...VIEW, tops }, 3, -1)).toBe(0);
  });

  it('counts a change at the top of the view as where the reader is, not below it', () => {
    expect(stepChange({ ...VIEW, tops: [-400, 108, 1200] }, 3, 1)).toBe(2);
  });

  it('counts a change at the top of the view as where the reader is, not above it', () => {
    expect(stepChange({ ...VIEW, tops: [-400, 108, 1200] }, 3, -1)).toBe(0);
  });

  it('wraps down to the first change when none lies below the view', () => {
    expect(stepChange({ ...VIEW, tops: [-900, -400] }, 2, 1)).toBe(0);
  });

  it('wraps up to the last change when none lies above the view', () => {
    expect(stepChange({ ...VIEW, tops: [300, 1200] }, 2, -1)).toBe(1);
  });

  it('skips a change that the page does not show', () => {
    expect(stepChange({ ...VIEW, tops: [undefined, 1200] }, 2, 1)).toBe(1);
  });

  it('starts from the view when the last step’s change scrolled out of it', () => {
    expect(stepChange({ ...VIEW, tops: [-900, -400, 300], last: 0 }, 3, 1)).toBe(2);
  });
});

describe('stepChange from the last step', () => {
  it('steps to the next change by number while the last one is in view', () => {
    // Changes 1 and 2 share a line, so only a step by number reaches 2.
    expect(stepChange({ ...VIEW, tops: [-400, 108, 108], last: 1 }, 3, 1)).toBe(2);
  });

  it('steps on from a change near the end that sits below the top of the view', () => {
    expect(stepChange({ ...VIEW, tops: [-400, 500, 700], last: 1 }, 3, 1)).toBe(2);
  });

  it('steps back to the change before by number', () => {
    expect(stepChange({ ...VIEW, tops: [-400, 108, 108], last: 2 }, 3, -1)).toBe(1);
  });

  it('wraps from the last change to the first', () => {
    expect(stepChange({ ...VIEW, tops: [-400, 108], last: 1 }, 2, 1)).toBe(0);
  });
});

describe('changeTops', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it("takes each change's top from its first marked element", () => {
    const container = document.createElement('article');
    container.innerHTML =
      '<p><del id="a" data-diff-change="0">old</del><ins id="b" data-diff-change="0">new</ins></p>' +
      '<p id="c" data-diff-change="2">added</p>';
    document.body.append(container);
    const tops: Record<string, number> = { a: 10, b: 20, c: 90 };
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      return new DOMRect(0, tops[this.id] ?? 0, 10, 10);
    });

    expect(changeTops(container, 3)).toEqual([10, undefined, 90]);
  });
});
