import { createHash } from 'node:crypto';
import { markdownFormat } from '@doc-review/core';
import { describe, expect, it } from 'vitest';
import { Anchoring, type AnchorStore } from './anchors';

/** A store whose revision text a test can change, as a rolled-back publish does. */
function storeHolding(texts: Map<string, string>): AnchorStore {
  return {
    revisionContent: (documentId, number) => texts.get(`${documentId}:${number}`),
    revisionHash: (documentId, number) => {
      const text = texts.get(`${documentId}:${number}`);
      return text === undefined ? undefined : createHash('sha256').update(text).digest('hex');
    },
    latestRevisionNumber: () => undefined,
    insertAnchor: () => undefined,
    anchorsOf: () => [],
  };
}

describe('Anchoring.revisionText', () => {
  it('renders again when the stored text of a revision changes', () => {
    const texts = new Map([['d_1:1', 'First text.']]);
    const anchoring = new Anchoring(storeHolding(texts), markdownFormat);
    expect(anchoring.revisionText('d_1', 1).rendered.text).toContain('First text.');

    texts.set('d_1:1', 'Second text.');
    const second = anchoring.revisionText('d_1', 1);

    expect(second.source).toBe('Second text.');
    expect(second.rendered).toEqual(markdownFormat.render('Second text.').rendered);
  });

  it('returns the cached rendering while the stored text stays the same', () => {
    const anchoring = new Anchoring(storeHolding(new Map([['d_1:1', 'Same.']])), markdownFormat);

    expect(anchoring.revisionText('d_1', 1)).toBe(anchoring.revisionText('d_1', 1));
  });

  it('fails for a revision the store lacks', () => {
    const anchoring = new Anchoring(storeHolding(new Map()), markdownFormat);

    expect(() => anchoring.revisionText('d_1', 1)).toThrow('Document d_1 has no revision 1.');
  });
});
