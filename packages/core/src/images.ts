import type { Element, Root } from 'hast';
import { visit } from 'unist-util-visit';
import {
  browserTrimUrl,
  classifyUrl,
  posixDirname,
  resolveInRepository,
} from './markdown/rewriteLocalUrls';

/**
 * The images a document may name, as the design's pictures describe: the
 * tool uploads them, and the server stores and serves them.
 */

/** The largest image the tool uploads and the server stores, in bytes. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/** The media types of the images the tool uploads and the server stores. */
export const IMAGE_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/svg+xml',
] as const;

export type ImageType = (typeof IMAGE_TYPES)[number];

export function isImageType(value: unknown): value is ImageType {
  return (IMAGE_TYPES as readonly unknown[]).includes(value);
}

function startsWith(bytes: Uint8Array, prefix: readonly number[], at = 0): boolean {
  return prefix.every((byte, index) => bytes[at + index] === byte);
}

function ascii(text: string): number[] {
  return [...text].map((character) => character.charCodeAt(0));
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];
const GIF87 = ascii('GIF87a');
const GIF89 = ascii('GIF89a');
const RIFF = ascii('RIFF');
const WEBP = ascii('WEBP');
const UTF8_BOM = [0xef, 0xbb, 0xbf];

/** Whether `byte` is XML whitespace: a space, a tab, a carriage return or a line feed. */
function isSpace(byte: number | undefined): boolean {
  return byte === 0x20 || byte === 0x09 || byte === 0x0d || byte === 0x0a;
}

/** The index of `needle` in `bytes` from `from`, or -1. */
function indexOf(bytes: Uint8Array, needle: readonly number[], from: number): number {
  for (let at = from; at + needle.length <= bytes.length; at++) {
    if (startsWith(bytes, needle, at)) return at;
  }
  return -1;
}

/**
 * The index just past a doctype that starts at `at`, or -1 when it never
 * closes. A doctype may hold an internal subset in brackets, and quoted
 * literals in it may hold `[`, `]` and `>` of their own.
 */
function skipDoctype(bytes: Uint8Array, at: number): number {
  let depth = 0;
  for (let index = at; index < bytes.length; index++) {
    const byte = bytes[index];
    if (byte === 0x22 || byte === 0x27) {
      index = bytes.indexOf(byte, index + 1);
      if (index < 0) return -1;
    } else if (byte === 0x5b) depth += 1;
    else if (byte === 0x5d) depth -= 1;
    else if (byte === 0x3e && depth <= 0) return index + 1;
  }
  return -1;
}

/**
 * Whether `bytes` hold an SVG image: after an optional byte order mark, an XML
 * declaration, comments, a doctype and whitespace, the first element is
 * `svg`. The check reads only ASCII markup, so it needs no XML parser.
 */
function isSvg(bytes: Uint8Array): boolean {
  let at = startsWith(bytes, UTF8_BOM) ? UTF8_BOM.length : 0;
  for (;;) {
    while (isSpace(bytes[at])) at += 1;
    if (startsWith(bytes, ascii('<?xml'), at)) {
      const end = indexOf(bytes, ascii('?>'), at);
      if (end < 0) return false;
      at = end + 2;
    } else if (startsWith(bytes, ascii('<!--'), at)) {
      const end = indexOf(bytes, ascii('-->'), at + 4);
      if (end < 0) return false;
      at = end + 3;
    } else if (startsWith(bytes, ascii('<!DOCTYPE'), at)) {
      at = skipDoctype(bytes, at);
      if (at < 0) return false;
    } else {
      const after = bytes[at + 4];
      return (
        startsWith(bytes, ascii('<svg'), at) && (isSpace(after) || after === 0x3e || after === 0x2f)
      );
    }
  }
}

/**
 * The type of the image that `bytes` hold, judged by their content, or null
 * when they hold no PNG, JPEG, GIF, WebP or SVG image. A file's name never
 * decides its type.
 */
export function imageType(bytes: Uint8Array): ImageType | null {
  if (startsWith(bytes, PNG)) return 'image/png';
  if (startsWith(bytes, JPEG)) return 'image/jpeg';
  if (startsWith(bytes, GIF87) || startsWith(bytes, GIF89)) return 'image/gif';
  if (startsWith(bytes, RIFF) && startsWith(bytes, WEBP, 8)) return 'image/webp';
  if (isSvg(bytes)) return 'image/svg+xml';
  return null;
}

/**
 * Whether an image's `src` names a local file, as opposed to a `data:` image,
 * a remote address or a fragment. A `file:` address counts as local, so the
 * tool can say why it uploads nothing for it.
 */
export function isLocalImageSource(src: string): boolean {
  const kind = classifyUrl(src).kind;
  return kind === 'relative' || kind === 'absolute';
}

/**
 * The path from the repository's root of the file that an image's `src`
 * names, in a document at `documentPath` from that root. A relative `src`
 * resolves against the document's folder, and one that starts with `/`
 * starts at the root, as a link does. Returns null when the `src` names no
 * local file, is a `file:` address, or climbs above the root.
 *
 * The caller must still resolve symbolic links in the result, because a link
 * inside the repository can lead outside it.
 */
export function imageFilePath(src: string, documentPath: string): string | null {
  if (/^file:/i.test(browserTrimUrl(src))) return null;
  const classified = classifyUrl(src);
  if (classified.kind !== 'relative' && classified.kind !== 'absolute') return null;
  const baseDir = documentPath.includes('/') ? posixDirname(documentPath) : '';
  const path = resolveInRepository(classified, baseDir);
  return path ? path.replace(/\/$/, '') || null : null;
}

/**
 * Gives the address the page loads an image from, given the image's `src` as
 * the document writes it. Returning undefined leaves the `src` as written.
 */
export type ImageAddress = (src: string) => string | undefined;

/**
 * List the `src` of every `img` in `tree` that names a local file, in
 * document order and each once, and give each one that `imageUrl` maps its
 * new address. The new `src` keeps the old one's fragment, so an SVG view
 * such as `sprite.svg#detail` still applies. `tree` must already be
 * sanitized, so the list holds only the images a reader sees, and the
 * sanitizer never sees the new addresses.
 */
export function localImages(tree: Root, imageUrl?: ImageAddress): string[] {
  const sources: string[] = [];
  const seen = new Set<string>();
  visit(tree, 'element', (node: Element) => {
    if (node.tagName !== 'img') return;
    const src = node.properties?.src;
    if (typeof src !== 'string' || !isLocalImageSource(src)) return;
    if (!seen.has(src)) {
      seen.add(src);
      sources.push(src);
    }
    const address = imageUrl?.(src);
    if (address !== undefined) {
      const hash = src.indexOf('#');
      node.properties.src = hash < 0 ? address : address + src.slice(hash);
    }
  });
  return sources;
}
