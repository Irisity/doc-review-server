import { describe, expect, it } from 'vitest';
import type { LocalImage } from './images';
import { uploadImages } from './publish';

describe('uploadImages', () => {
  it('uploads a file once however many documents and sources name it', async () => {
    const calls: { path: string; body: unknown }[] = [];
    const client = {
      post: async <T>(path: string, body: unknown): Promise<T> => {
        calls.push({ path, body });
        return { sha256: `sha-${calls.length}` } as T;
      },
    };
    const chart: LocalImage = {
      realPath: '/repo/docs/img/chart.png',
      type: 'image/png',
      content: Buffer.from('chart'),
    };
    const logo: LocalImage = {
      realPath: '/repo/docs/img/logo.png',
      type: 'image/png',
      content: Buffer.from('logo'),
    };

    const maps = await uploadImages(client, [
      new Map([['img/chart.png', chart]]),
      new Map([
        ['/docs/img/chart.png', chart],
        ['/docs/img/logo.png', logo],
      ]),
    ]);

    expect(calls.map((call) => call.path)).toEqual(['/api/v1/images', '/api/v1/images']);
    expect(maps[0].get('img/chart.png')).toBe('sha-1');
    expect(maps[1].get('/docs/img/chart.png')).toBe('sha-1');
    expect(maps[1].get('/docs/img/logo.png')).toBe('sha-2');
  });
});
