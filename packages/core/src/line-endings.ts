/**
 * Convert every line ending to a plain newline.
 *
 * The browser's HTML parser turns each `\r\n`, and each lone `\r`, into `\n`,
 * while the markdown parser keeps the carriage returns in its text. The
 * server stores the converted text, so both sides render the same characters.
 * Line numbers stay the same, because the conversion removes no line breaks.
 */
export function normalizeLineEndings(source: string): string {
  return source.replace(/\r\n?/g, '\n');
}
