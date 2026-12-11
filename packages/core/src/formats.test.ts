import { describe, expect, it } from 'vitest';
import { formatFor } from './formats';
import { htmlFormat } from './html/plugin';
import { markdownFormat } from './markdown/plugin';

describe('formatFor', () => {
  it('picks HTML for a path that ends in .html or .htm, in any case', () => {
    expect(formatFor('docs/report.html')).toBe(htmlFormat);
    expect(formatFor('deck.HTM')).toBe(htmlFormat);
  });

  it('picks markdown for every other path', () => {
    expect(formatFor('docs/plan.md')).toBe(markdownFormat);
    expect(formatFor('README')).toBe(markdownFormat);
    expect(formatFor('docs/html.txt')).toBe(markdownFormat);
  });
});
