import type { FormatPlugin } from './format';
import { htmlFormat } from './html/plugin';
import { markdownFormat } from './markdown/plugin';

/**
 * The format of the document at `path`, as the design's format term
 * describes: HTML for a path that ends in `.html` or `.htm`, in any case, and
 * markdown for every other path.
 */
export function formatFor(path: string): FormatPlugin {
  return /\.html?$/i.test(path) ? htmlFormat : markdownFormat;
}
