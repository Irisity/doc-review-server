import { afterEach, describe, expect, it } from 'vitest';
import { paintHighlights, showActiveThread, type Highlight } from './comment-highlights';
import { markDiagram } from './diagrams';

const SVG = 'xmlns="http://www.w3.org/2000/svg"';

function page(html: string): HTMLElement {
  const container = document.createElement('article');
  container.innerHTML = html;
  document.body.append(container);
  return container;
}

/** Register the elements matching `selector` as diagrams 0, 1, ... in order. */
function diagramsIn(container: HTMLElement, selector = '.diagram'): HTMLElement[] {
  const diagrams = [...container.querySelectorAll<HTMLElement>(selector)];
  diagrams.forEach((d, i) => markDiagram(d, i));
  return diagrams;
}

const highlight = (overrides: Partial<Highlight>): Highlight => ({
  id: 't1',
  quote: '',
  prefix: '',
  suffix: '',
  ...overrides,
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('paintHighlights', () => {
  it('puts a repeated quote where its context matches, even when the hint points elsewhere', () => {
    const container = page('<p>First, run the tests.</p><p>Then run the tests again.</p>');
    const unpainted = paintHighlights(
      container,
      // The server's offset counts diagram code, so it can point at the wrong repeat.
      [highlight({ quote: 'run the tests', prefix: 'Then ', suffix: ' again.', hint: 0 })],
      [],
      null,
    );
    const mark = container.querySelector('mark[data-comment-ids="t1"]');
    expect(mark?.closest('p')?.textContent).toBe('Then run the tests again.');
    expect(unpainted.size).toBe(0);
  });

  it('reports a thread whose quote the page cannot find', () => {
    const container = page('<p>Some text.</p>');
    const unpainted = paintHighlights(
      container,
      [highlight({ id: 'lost', quote: 'words that are gone' })],
      [],
      null,
    );
    expect([...unpainted]).toEqual(['lost']);
    expect(container.querySelector('mark')).toBeNull();
  });

  it('never puts a text comment on a diagram label with the same words', () => {
    const container = page(
      `<div class="diagram"><svg ${SVG}><foreignObject><div><span>Web client</span></div></foreignObject></svg></div>` +
        '<p>The Web client draws it.</p>',
    );
    paintHighlights(container, [highlight({ quote: 'Web client' })], diagramsIn(container), null);
    expect(container.querySelector('mark')?.closest('p')).not.toBeNull();
    expect(container.querySelector('.diagram mark')).toBeNull();
  });

  it('highlights a label only in the diagram the comment names', () => {
    const label = `<svg ${SVG}><foreignObject><div><span>Server</span></div></foreignObject></svg>`;
    const container = page(
      `<div class="diagram">${label}</div><p>Between.</p><div class="diagram">${label}</div>`,
    );
    const diagrams = diagramsIn(container);
    paintHighlights(container, [highlight({ quote: 'Server', diagramIndex: 1 })], diagrams, null);
    expect(diagrams[0].querySelector('mark')).toBeNull();
    expect(diagrams[1].querySelector('mark[data-comment-ids="t1"]')?.textContent).toBe('Server');
  });

  it('marks an SVG text label without putting HTML inside it', () => {
    const container = page(`<div class="diagram"><svg ${SVG}><text>Store</text></svg></div>`);
    const diagrams = diagramsIn(container);
    paintHighlights(container, [highlight({ quote: 'Store', diagramIndex: 0 })], diagrams, null);
    const text = container.querySelector('text') as SVGElement;
    expect(text.dataset.commentIds).toBe('t1');
    expect(container.querySelector('mark')).toBeNull();
  });

  it('highlights the whole diagram when its label is not there', () => {
    const container = page(
      `<div class="diagram"><svg ${SVG}><foreignObject><div><span>Server</span></div></foreignObject></svg></div>`,
    );
    const diagrams = diagramsIn(container);
    const unpainted = paintHighlights(
      container,
      [highlight({ quote: 'Renamed label', diagramIndex: 0 })],
      diagrams,
      null,
    );
    expect(diagrams[0].dataset.commentIds).toBe('t1');
    expect(diagrams[0].classList.contains('diagram-comment-highlight')).toBe(true);
    expect(unpainted.size).toBe(0);
  });

  it('highlights a diagram that is not drawn yet as a whole', () => {
    const container = page('<pre class="diagram"><code>graph TD; A[Server]</code></pre>');
    const diagrams = diagramsIn(container);
    paintHighlights(container, [highlight({ quote: 'Server', diagramIndex: 0 })], diagrams, null);
    expect(diagrams[0].dataset.commentIds).toBe('t1');
    expect(container.querySelector('mark')).toBeNull();
  });

  it('reports a diagram comment when the revision has no such diagram', () => {
    const container = page('<p>No diagrams.</p>');
    const unpainted = paintHighlights(
      container,
      [highlight({ quote: 'Server', diagramIndex: 3 })],
      [],
      null,
    );
    expect([...unpainted]).toEqual(['t1']);
  });

  it('marks the selection a new comment is written on, at its exact offset', () => {
    const container = page('<p>same words, then same words</p>');
    paintHighlights(container, [], [], {
      text: 'same words',
      contextBefore: '',
      contextAfter: '',
      offset: 17,
    });
    const mark = container.querySelector('mark[data-selection-mark]');
    expect(mark?.textContent).toBe('same words');
    expect(mark?.previousSibling?.textContent).toBe('same words, then ');
  });
});

describe('showActiveThread', () => {
  it('restyles the highlights of a diagram when the active thread changes', () => {
    const container = page(
      `<div class="mermaid-block"><svg ${SVG}><foreignObject><mark data-comment-ids="t1">A</mark></foreignObject>` +
        '<g><rect data-mdr-highlight-part="background" data-mdr-highlight-for="mdr-hl-x-t1"></rect>' +
        '<rect data-mdr-highlight-part="underline" data-mdr-highlight-for="mdr-hl-x-t1"></rect></g></svg></div>',
    );
    const mark = container.querySelector<HTMLElement>('mark')!;
    const [background, underline] = container.querySelectorAll('rect');

    showActiveThread(container, 't1');
    expect(mark.hasAttribute('data-active')).toBe(true);
    expect(mark.style.outline).not.toBe('none');
    expect(background.getAttribute('style')).toContain('fill-opacity: 0.2');
    expect(underline.getAttribute('height')).toBe('2.5');

    showActiveThread(container, null);
    expect(mark.hasAttribute('data-active')).toBe(false);
    expect(mark.style.outline).toBe('none');
    expect(background.getAttribute('style')).toContain('fill-opacity: 0.12');
    expect(underline.getAttribute('height')).toBe('2');
  });
});
