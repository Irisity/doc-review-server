import { DIFF_CHANGE_ATTRIBUTE } from './diff-marks';

/** Where the reader is when they step to the previous or next change of a diff. */
export interface StepStart {
  /**
   * Each change's top in the window, by change number. A change missing
   * from the page has no top.
   */
  tops: readonly (number | undefined)[];
  /** The bottom of the sticky bars, which is the top of the reader's view. */
  line: number;
  /** The bottom of the reader's view, which is the window's height. */
  bottom: number;
  /** The change the last step went to, if any. */
  last?: number;
}

/**
 * How far below the bars a change may sit and still count as the one the
 * reader is at. A step scrolls a change to 0.5rem below the bars.
 */
const AT_THE_TOP = 12;

/**
 * The change one step from where the reader is, down for `direction` 1 and
 * up for -1. A step wraps around at either end. `count` must be at least 1.
 *
 * - While the last step's change is still in view, the step goes to the
 *   change next to it by number. Changes on one line then take one step
 *   each, and so do changes near the end, which the page can't scroll to
 *   the top of the view.
 * - Otherwise the step goes down to the first change below the top of the
 *   view, or up to the last change above it.
 */
export function stepChange(start: StepStart, count: number, direction: 1 | -1): number {
  const { tops, line, bottom, last } = start;
  const lastTop = last === undefined ? undefined : tops[last];
  // The bars may cover a pixel of a change that a step put just below them.
  if (last !== undefined && lastTop !== undefined && lastTop >= line - 1 && lastTop < bottom) {
    return (last + direction + count) % count;
  }
  if (direction === 1) {
    for (let change = 0; change < count; change++) {
      const top = tops[change];
      if (top !== undefined && top > line + AT_THE_TOP) return change;
    }
    return 0;
  }
  for (let change = count - 1; change >= 0; change--) {
    const top = tops[change];
    if (top !== undefined && top < line) return change;
  }
  return count - 1;
}

/** Each change's top in the window, by change number, from its first marked element. */
export function changeTops(container: HTMLElement, count: number): (number | undefined)[] {
  const tops: (number | undefined)[] = Array.from({ length: count }, () => undefined);
  for (const element of container.querySelectorAll(`[${DIFF_CHANGE_ATTRIBUTE}]`)) {
    const change = Number(element.getAttribute(DIFF_CHANGE_ATTRIBUTE));
    if (change < count && tops[change] === undefined) {
      tops[change] = element.getBoundingClientRect().top;
    }
  }
  return tops;
}
