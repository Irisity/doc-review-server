/**
 * What the page address names: the review, and optionally the document and
 * the revision in view. A missing document means the review's first document,
 * and a missing revision means the document's latest. The page fills a missing
 * document and revision into its address once it knows them, so only a link
 * from outside the page, such as the one `doc-review publish` prints, leaves
 * them out.
 */
export interface PageAddress {
  reviewId: string;
  documentId?: string;
  revision?: number;
  /**
   * In the diff view, the older revision that the diff compares with
   * `revision`. Without it, the page shows `revision` in full.
   */
  compare?: number;
}

/**
 * Read a page address such as `/r/abc?document=d1&revision=2`, or
 * `/r/abc?document=d1&revision=3&compare=1` for the diff from revision 1 to
 * revision 3. Returns null when the path isn't a review page. A revision that
 * isn't a whole number above zero counts as missing. So does a `compare`
 * without a revision, or one at or after the revision.
 */
export function parseAddress(pathname: string, search: string): PageAddress | null {
  const match = /^\/r\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  let reviewId: string;
  try {
    reviewId = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  const params = new URLSearchParams(search);
  const address: PageAddress = { reviewId };
  const documentId = params.get('document');
  if (documentId) address.documentId = documentId;
  const revision = Number(params.get('revision'));
  if (Number.isSafeInteger(revision) && revision > 0) address.revision = revision;
  const compare = Number(params.get('compare'));
  if (
    address.revision !== undefined &&
    Number.isSafeInteger(compare) &&
    compare > 0 &&
    compare < address.revision
  ) {
    address.compare = compare;
  }
  return address;
}

/** Build the path and query for an address, the inverse of `parseAddress`. */
export function buildAddress(address: PageAddress): string {
  const params = new URLSearchParams();
  if (address.documentId) params.set('document', address.documentId);
  if (address.revision !== undefined) params.set('revision', String(address.revision));
  if (address.compare !== undefined) params.set('compare', String(address.compare));
  const query = params.toString();
  return `/r/${encodeURIComponent(address.reviewId)}${query ? `?${query}` : ''}`;
}
