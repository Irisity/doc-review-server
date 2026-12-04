const SVG_NS = 'http://www.w3.org/2000/svg';

// The element that stands for each Mermaid diagram on the page, with its index
// in source order. The page keeps this outside the DOM, because a document can
// write any data attribute or class itself and so fake a diagram.
const diagramIndexes = new WeakMap<Element, number>();

/**
 * Record that `element` stands for the diagram at `index`, counted from 0 over
 * every Mermaid code block in source order, as the server counts them. The
 * element is the drawn diagram, its error message, or the code block itself
 * while the diagram isn't drawn.
 */
export function markDiagram(element: Element, index: number): void {
  diagramIndexes.set(element, index);
}

export interface DiagramElement {
  element: Element;
  index: number;
}

/** The diagram that holds `node`, looking no higher than `root`, or null. */
export function diagramOf(node: Node, root: Node): DiagramElement | null {
  let el: Element | null =
    node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  while (el && el !== root) {
    const index = diagramIndexes.get(el);
    if (index !== undefined) return { element: el, index };
    el = el.parentElement;
  }
  return null;
}

/**
 * The label that holds `node` inside a drawn diagram, or null. Mermaid draws a
 * label either as HTML inside a `foreignObject`, or as an SVG `text` element.
 */
export function labelOf(node: Node, diagram: Element): Element | null {
  let el: Element | null =
    node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  while (el && el !== diagram) {
    if (el.namespaceURI === SVG_NS) {
      const tag = el.tagName.toLowerCase();
      if (tag === 'foreignobject' || tag === 'text') return el;
    }
    el = el.parentElement;
  }
  return null;
}
