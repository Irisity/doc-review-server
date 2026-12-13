import { imageType, MAX_IMAGE_BYTES, type ImageType } from '@doc-review/core';

/** An image as the store keeps it, once per content. */
export interface StoredImage {
  /** The lowercase hex SHA-256 of `content`, which names the image. */
  sha256: string;
  mediaType: string;
  content: Uint8Array;
}

/** The storage that images need. The store implements it. */
export interface ImageStore {
  /** Whether the store holds the image named `sha256`. */
  hasImage(sha256: string): boolean;
  /**
   * Store an image, unless the store already holds one with its `sha256`.
   * Returns true when it stored the image, and false when it already held it.
   */
  saveImage(image: StoredImage): boolean;
  /**
   * The image named `sha256`, when a revision of the review names it, or
   * undefined otherwise, whether the image exists or not.
   */
  reviewImage(reviewId: string, sha256: string): StoredImage | undefined;
}

/** Why an upload was refused. The HTTP layer turns each kind into a status. */
export class ImageError extends Error {
  readonly kind: 'too-large' | 'not-base64' | 'not-image' | 'wrong-type';

  constructor(kind: ImageError['kind'], message: string) {
    super(message);
    this.kind = kind;
  }
}

/** Whether `text` is base64 in its standard alphabet, with padding where the length needs it. */
function isBase64(text: string): boolean {
  return text.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(text);
}

export interface UploadDependencies {
  store: ImageStore;
  sha256: (content: Uint8Array) => string;
}

/**
 * Store one image that the tool uploads, as the design's pictures describe.
 * The content must be base64. The server trusts none of the tool's checks, so
 * it checks the size, and judges the type by the content and compares it with
 * `type`. Returns the image's `sha256`, and whether the store did not hold
 * the image before.
 */
export function uploadImage(
  deps: UploadDependencies,
  type: ImageType,
  base64: string,
): { sha256: string; created: boolean } {
  // Three bytes take four characters, so this bounds the decoded size before
  // anything is decoded.
  if (base64.length > (Math.ceil(MAX_IMAGE_BYTES / 3) + 1) * 4) throw tooLarge();
  if (!isBase64(base64)) {
    throw new ImageError('not-base64', 'The image content is not base64.');
  }
  const content = Buffer.from(base64, 'base64');
  if (content.length > MAX_IMAGE_BYTES) throw tooLarge();
  const actual = imageType(content);
  if (actual === null) {
    throw new ImageError('not-image', 'The content holds no PNG, JPEG, GIF, WebP or SVG image.');
  }
  if (actual !== type) {
    throw new ImageError('wrong-type', `The content holds ${actual}, not ${type}.`);
  }
  const sha256 = deps.sha256(content);
  const created = deps.store.saveImage({ sha256, mediaType: type, content });
  return { sha256, created };
}

function tooLarge(): ImageError {
  return new ImageError(
    'too-large',
    `An image may hold at most ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`,
  );
}
