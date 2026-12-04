import { describe, expect, it } from 'vitest';
import { SseParser } from './sse';

describe('SseParser', () => {
  it('yields each message with its id once the blank line ends it', () => {
    const parser = new SseParser();

    expect(parser.push('data: {"seq":5}\nid: 5\n')).toEqual([]);
    expect(parser.push('\n')).toEqual([{ data: '{"seq":5}', id: '5' }]);
  });

  it('joins a message split across chunks, even inside a line', () => {
    const parser = new SseParser();

    expect([...parser.push('da'), ...parser.push('ta: one\r'), ...parser.push('\n\r\n')]).toEqual([
      { data: 'one' },
    ]);
  });

  it('skips keepalive comments', () => {
    const parser = new SseParser();

    expect(parser.push(': keepalive\n\ndata: two\n\n')).toEqual([{ data: 'two' }]);
  });

  it('yields an id that comes without data', () => {
    expect(new SseParser().push('id: 3\n\n')).toEqual([{ id: '3' }]);
  });

  it('joins several data lines with a newline', () => {
    expect(new SseParser().push('data: a\ndata: b\n\n')).toEqual([{ data: 'a\nb' }]);
  });
});
