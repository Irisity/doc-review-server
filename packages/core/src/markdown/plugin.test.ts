import { describe, expect, it } from 'vitest';
import { markdownFormat } from './plugin';

describe('markdownFormat', () => {
  it('converts line endings when it normalizes a revision', () => {
    expect(markdownFormat.normalize('a\r\nb')).toBe('a\nb');
  });

  it("renders a person's HTML comment and hides a tool's directive", () => {
    const { rendered } = markdownFormat.render(
      '<!-- prettier-ignore -->\n\n<!-- A note for the reader -->\n',
    );
    expect(rendered.text).toContain('A note for the reader');
    expect(rendered.text).not.toContain('prettier-ignore');
  });

  it('renders a single line break inside a paragraph as a soft break', () => {
    const { html } = markdownFormat.render('one\ntwo');
    expect(html).not.toContain('<br>');
  });

  it('gives the source lines of a rendered quote', () => {
    const source = '# Title\n\nFirst line\nsecond line.\n';
    const { rendered } = markdownFormat.render(source);
    const at = rendered.text.indexOf('second');
    const span = markdownFormat.sourceSpan(rendered, at, at + 'second line'.length)!;
    expect(markdownFormat.sourceLines(source, span)).toEqual({ start: 4, end: 4 });
  });
});
