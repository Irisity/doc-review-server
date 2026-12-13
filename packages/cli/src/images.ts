import { readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { formatFor } from '@doc-review/core/formats';
import { imageFilePath, imageType, MAX_IMAGE_BYTES, type ImageType } from '@doc-review/core/images';

/** An image file that a document names, read and checked, ready to upload. */
export interface LocalImage {
  /** The file's path with symbolic links resolved, which names it once per publish. */
  realPath: string;
  type: ImageType;
  content: Buffer;
}

/** The images of one document: the ones to upload, and why the others will not load. */
export interface DocumentImages {
  /** Each image to upload, by its `src` as the document writes it. */
  images: Map<string, LocalImage>;
  /** One line for each image that the tool refuses, saying why. */
  refusals: string[];
}

/** The document a publish names, with what the tool needs to find its images. */
export interface ImageSource {
  /** The document's path from its repository's root. */
  path: string;
  /** The document's file with symbolic links resolved. */
  realPath: string;
  content: string;
  /** Whether the document sits in a git repository, which bounds the files it may name. */
  inRepository: boolean;
}

/**
 * The folder whose files a document may name as images: its repository's
 * root, or outside a repository the document's own folder. The document's
 * path from that folder is `path`, so the folder lies that many levels up.
 */
function uploadRoot(realPath: string, path: string): string {
  const levels = path.split('/').length - 1;
  return resolve(dirname(realPath), ...Array<string>(levels).fill('..'));
}

/**
 * Find the local images that a document names, and read and check each file,
 * as the design's pictures describe:
 *
 * - The document renders with its format, which lists each image whose `src`
 *   names a local file.
 * - A file must sit inside the document's repository, or inside the
 *   document's folder outside a repository, after symbolic links resolve.
 * - A file must hold at most 10 MB, and a PNG, JPEG, GIF, WebP or SVG image,
 *   judged by its content.
 */
export function findImages(document: ImageSource): DocumentImages {
  const format = formatFor(document.path);
  const { images: sources } = format.render(format.normalize(document.content), {
    path: document.path,
  });
  const root = uploadRoot(document.realPath, document.path);
  const scope = document.inRepository ? "the document's repository" : "the document's folder";
  const images = new Map<string, LocalImage>();
  const refusals: string[] = [];
  for (const src of sources) {
    const result = readImage(src, document.path, root, scope);
    if (typeof result === 'string') {
      refusals.push(`The image ${src} will not load, because ${result}.`);
    } else {
      images.set(src, result);
    }
  }
  return { images, refusals };
}

/** Why the tool refuses an image whose file the system would not open. */
function refusalOf(error: unknown): string {
  return (error as NodeJS.ErrnoException).code === 'ENOENT'
    ? 'the file does not exist'
    : (error as Error).message;
}

/** Read the image file that `src` names, or say why the tool refuses it. */
function readImage(
  src: string,
  documentPath: string,
  root: string,
  scope: string,
): LocalImage | string {
  const path = imageFilePath(src, documentPath);
  if (path === null) return `it names no file inside ${scope}`;
  let realPath: string;
  try {
    realPath = realpathSync(join(root, ...path.split('/')));
  } catch (error) {
    return refusalOf(error);
  }
  // A symbolic link inside the root can lead outside it, so the resolved
  // path is the one that must sit inside.
  if (!realPath.startsWith(root.endsWith(sep) ? root : root + sep)) {
    return `the file it names leads outside ${scope}`;
  }
  const tooLarge = `the file is larger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB`;
  let content: Buffer;
  try {
    const stat = statSync(realPath);
    if (!stat.isFile()) return 'it names a folder';
    if (stat.size > MAX_IMAGE_BYTES) return tooLarge;
    content = readFileSync(realPath);
  } catch (error) {
    return refusalOf(error);
  }
  // A file can grow between the size check and the read.
  if (content.length > MAX_IMAGE_BYTES) return tooLarge;
  const type = imageType(content);
  if (type === null) return 'the file holds no PNG, JPEG, GIF, WebP or SVG image';
  return { realPath, type, content };
}
