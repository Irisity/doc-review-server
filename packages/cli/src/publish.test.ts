import { describe, expect, it } from 'vitest';
import type { LocalImage } from './images';
import { reopenedChange, uploadImages, type PublishResponse } from './publish';

type File = PublishResponse['files'][number];

function response(reopened: boolean, files: Partial<File>[]): PublishResponse {
  return {
    review: {
      id: 'r_x',
      title: 'Plan',
      state: 'open',
      url: 'http://127.0.0.1:6380/r/r_x',
      created: false,
      reopened,
    },
    files: files.map((file, index) => ({
      repository: 'Irisity/example',
      path: `docs/file${index}.md`,
      documentId: `d_${index}`,
      revision: 2,
      skipped: false,
      ...file,
    })),
  };
}

describe('reopenedChange', () => {
  it('links to the diff from the revision before, when the publish reopened the review', () => {
    const change = reopenedChange(response(true, [{ revision: 4 }]));

    expect(change).toEqual({
      link: 'http://127.0.0.1:6380/r/r_x?document=d_0&revision=4&compare=3',
      repository: 'Irisity/example',
      path: 'docs/file0.md',
      from: 3,
      to: 4,
    });
  });

  it('gives no diff when the publish did not reopen the review', () => {
    expect(reopenedChange(response(false, [{ revision: 4 }]))).toBeNull();
  });

  it('links to the first file that got a revision with one before it', () => {
    const change = reopenedChange(
      response(true, [
        { revision: 3, skipped: true },
        { revision: 1 },
        { revision: 5, path: 'docs/changed.md', documentId: 'd_changed' },
        { revision: 7 },
      ]),
    );

    expect(change?.path).toBe('docs/changed.md');
    expect(change?.link).toBe(
      'http://127.0.0.1:6380/r/r_x?document=d_changed&revision=5&compare=4',
    );
  });

  it('gives no diff when every file was skipped or is new', () => {
    const change = reopenedChange(
      response(true, [{ revision: 3, skipped: true }, { revision: 1 }]),
    );

    expect(change).toBeNull();
  });
});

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
