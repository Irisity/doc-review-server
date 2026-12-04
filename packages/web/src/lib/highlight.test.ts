import { markdownFormat } from '@doc-review/core';
import { describe, expect, it } from 'vitest';
import { highlightCode } from './highlight';
import { sanitizeRenderedMarkdown } from './sanitize-html';
import { getVisibleTextContent } from './visible-text';

function visibleText(html: string): string {
  const container = document.createElement('div');
  container.innerHTML = sanitizeRenderedMarkdown(html);
  return getVisibleTextContent(container);
}

describe('highlightCode', () => {
  it('wraps the tokens of a fence that names its language', () => {
    const { html } = markdownFormat.render('```ts\nconst answer = "yes";\n```\n');
    const highlighted = highlightCode(html);
    expect(highlighted).toContain('class="hljs-keyword"');
    expect(highlighted).toContain('class="hljs-string"');
  });

  it('adds no visible text', () => {
    const source = [
      '# Code',
      '',
      '```ts',
      'const a = 1 < 2 && "x" !== \'y\'; // done',
      '```',
      '',
      'Text with `inline code` and &amp; an entity.',
      '',
      '```python',
      'def f(x):',
      '    return x  # tab\tafter',
      '```',
    ].join('\n');
    const { html } = markdownFormat.render(source);
    expect(visibleText(highlightCode(html))).toBe(visibleText(html));
  });

  it('leaves a fence without a language plain', () => {
    const { html } = markdownFormat.render('```\nconst x = 1;\n```\n');
    expect(highlightCode(html)).not.toContain('hljs-');
  });

  it('leaves a Mermaid fence plain, so the diagram renderer reads its text', () => {
    const { html } = markdownFormat.render('```mermaid\ngraph TD\n  A --> B\n```\n');
    const highlighted = highlightCode(html);
    expect(highlighted).not.toContain('hljs-');
    const code = document.createElement('div');
    code.innerHTML = highlighted;
    expect(code.querySelector('code.language-mermaid')?.textContent).toBe('graph TD\n  A --> B\n');
  });
});
