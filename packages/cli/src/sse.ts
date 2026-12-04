/**
 * One Server-Sent Events message: its `data` lines joined, and its `id` when
 * it has one. A message with an `id` and no `data` only moves the reader's
 * last event id.
 */
export interface SseMessage {
  id?: string;
  data?: string;
}

/**
 * Splits a Server-Sent Events stream into messages, as the HTML standard's
 * event stream format describes it. A comment line, such as a keepalive,
 * yields nothing, and so does a message with neither `data` nor `id`.
 */
export class SseParser {
  private buffer = '';
  private data: string[] = [];
  private id: string | undefined;

  /** Add a chunk of the stream, and return the messages it completes. */
  push(chunk: string): SseMessage[] {
    this.buffer += chunk;
    const messages: SseMessage[] = [];
    for (;;) {
      const match = /\r\n|\r|\n/.exec(this.buffer);
      // A lone \r at the end may be the first half of \r\n, so wait for more.
      if (!match || (match[0] === '\r' && match.index === this.buffer.length - 1)) break;
      const line = this.buffer.slice(0, match.index);
      this.buffer = this.buffer.slice(match.index + match[0].length);
      if (line === '') {
        if (this.data.length > 0 || this.id !== undefined) {
          messages.push({
            ...(this.data.length > 0 && { data: this.data.join('\n') }),
            ...(this.id !== undefined && { id: this.id }),
          });
        }
        this.data = [];
        this.id = undefined;
        continue;
      }
      if (line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon < 0 ? line : line.slice(0, colon);
      let value = colon < 0 ? '' : line.slice(colon + 1);
      if (value.startsWith(' ')) value = value.slice(1);
      if (field === 'data') this.data.push(value);
      else if (field === 'id') this.id = value;
    }
    return messages;
  }
}
