export type {
  FormatPlugin,
  LineRange,
  RenderContext,
  RenderedRevision,
  RenderedText,
  SourceSpan,
} from './format';
export { MAX_COMMENT_BYTES } from './comments';
export { normalizeLineEndings } from './line-endings';
export { sourceLines, sourceSpan } from './source-span';
export { markdownRunSource } from './markdown/link-definitions';
export { markdownFormat, renderMarkdownRevision, MARKDOWN_RENDER_OPTIONS } from './markdown/plugin';
export { htmlFormat, readHtmlQuote } from './html/plugin';
export { formatFor } from './formats';
export {
  IMAGE_TYPES,
  MAX_IMAGE_BYTES,
  imageFilePath,
  imageType,
  isImageType,
  isLocalImageSource,
  type ImageAddress,
  type ImageType,
} from './images';
export { BODY_CLASS, DIFF_UNIT_ATTRIBUTE, ROOT_CLASS, renderHtmlRevision } from './html/render';
export { ID_PREFIX } from './html/sanitize';
export { CONTAINER_NAME, DOCUMENT_CLASS, scopeCss, type ScopeCssOptions } from './html/scope-css';
export {
  RESERVED_DATA_NAMES,
  RESERVED_DATA_PREFIXES,
  isReservedDataAttribute,
} from './html/reserved-attributes';
export { browserTrimUrl } from './markdown/rewriteLocalUrls';
export { renderMarkdown, renderMarkdownTree } from './markdown/pipeline';
export type { RenderOptions, RenderedMarkdown } from './markdown/pipeline';
export {
  CLIENT_HEADER,
  MAX_NONCE_LENGTH,
  NONCE_HEADER,
  UPDATE_INSTRUCTION,
  VERSION,
  compareVersions,
  isVersion,
} from './version';
export type { TracedBlock } from './format';
export {
  APPROXIMATE_THRESHOLD,
  CONTEXT_LENGTH,
  anchorLines,
  placeSelection,
  reanchor,
} from './anchoring/anchor';
export type {
  Anchor,
  AnchorBase,
  AnchorHint,
  AnchorStatus,
  ReanchorOptions,
  RevisionText,
  Selection,
} from './anchoring/anchor';
export { findQuote } from './anchoring/find-quote';
export type { QuoteContext, QuoteMatch, TextRange } from './anchoring/find-quote';
export { sourceChanges } from './anchoring/source-changes';
export type { SourceChange } from './anchoring/source-changes';
export type { DiffUnit } from './format';
export { diffRevisions } from './diff/revision-diff';
export type {
  AddedUnit,
  DeletedText,
  DiffInput,
  InsertedText,
  RemovedPlacement,
  RemovedUnits,
  RevisionDiff,
} from './diff/revision-diff';
