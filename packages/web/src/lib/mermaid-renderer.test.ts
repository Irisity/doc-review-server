import { expect, it } from 'vitest';
import { renderMermaidBlock } from './mermaid-renderer';

it('leaves no error graphic on the page for a diagram that cannot be drawn', async () => {
  const result = await renderMermaidBlock('graph TD; A-->', 'light');
  expect(result).toHaveProperty('error');
  expect(document.querySelector('[id^="dmermaid-svg-"]')).toBeNull();
}, 30_000);
