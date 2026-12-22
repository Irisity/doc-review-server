import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeEventStreams } from '../test/fake-event-stream';
import { App } from './App';
import type { Checkpoint, CommentThread, Me, Review } from './lib/api';
import { paragraphMargin } from './lib/change-steps';

const ME: Me = { id: 'u-reviewer', name: 'Rui' };

const CONTENT: Record<number, string> = {
  1: '# Plan\n\nWe ship on Monday.\n\nThe team reviews the rollout.\n',
  2: '# Plan\n\nWe ship on Friday.\n\nThe team reviews the rollout.\n',
  3: '# Plan\n\nWe ship on Friday.\n\nThe team reviews the rollout.\n\nA new closing note.\n',
  // Revision 4 only rewraps revision 2.
  4: '# Plan\n\nWe ship\non Friday.\n\nThe team reviews the rollout.\n',
};

const PUBLISHED = '2026-12-04T09:00:00Z';

/**
 * A server with one document, whose revisions and checkpoint the test sets.
 * It answers a checkpoint request by moving the checkpoint, as the real one does.
 */
function fakeServer(options: {
  revisions: number;
  checkpoint?: number;
  threads?: CommentThread[];
  /** The text of the revisions that differ from CONTENT, by revision number. */
  content?: Record<number, string>;
  /** The image that each image path of a revision names, by revision number. */
  images?: Record<number, Record<string, string>>;
}) {
  const state = {
    revisions: options.revisions,
    checkpoint: options.checkpoint,
    threads: options.threads ?? [],
  };
  const writes: { url: string; body: unknown }[] = [];
  const review = (): Review => ({
    id: 'r1',
    title: 'Milestone 2',
    state: 'open',
    owner: { id: 'u-author', name: 'Ada' },
    documents: [
      {
        id: 'plan',
        repository: 'org/server',
        path: 'plan.md',
        revisions: Array.from({ length: state.revisions }, (_, i) => ({
          number: i + 1,
          publishedAt: PUBLISHED,
        })),
        ...(state.checkpoint !== undefined && {
          checkpoint: { revision: state.checkpoint, reviewedAt: PUBLISHED },
        }),
      },
    ],
  });
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method && init.method !== 'GET') {
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      writes.push({ url, body });
      if (url.endsWith('/checkpoint')) {
        const { revision } = body as { revision: number };
        state.checkpoint = Math.max(state.checkpoint ?? 0, revision);
        const answer: Checkpoint & { documentId: string } = {
          documentId: 'plan',
          revision: state.checkpoint,
          reviewedAt: PUBLISHED,
        };
        return Response.json(answer);
      }
      return Response.json({ id: 'new' }, { status: 201 });
    }
    if (url === '/api/v1/me') return Response.json(ME);
    if (url === '/api/v1/reviews/r1') return Response.json(review());
    if (url === '/api/v1/reviews/r1/comments') return Response.json({ threads: state.threads });
    const match = /^\/api\/v1\/reviews\/r1\/documents\/plan\/revisions\/(\d+)$/.exec(url);
    const number = Number(match?.[1]);
    return Response.json({
      number,
      publishedAt: PUBLISHED,
      content: options.content?.[number] ?? CONTENT[number],
      images: options.images?.[number] ?? {},
    });
  });
  return { fetchFn: fetchFn as unknown as typeof fetch, state, writes };
}

async function openPage(server: ReturnType<typeof fakeServer>, path = '/r/r1') {
  const events = fakeEventStreams();
  window.history.replaceState(null, '', path);
  render(<App fetchFn={server.fetchFn} eventSource={events.EventSource} />);
  await screen.findByRole('heading', { name: 'Plan' });
  return events.latest();
}

const article = () => screen.getByRole('article', { name: 'Document' });
const diffSwitch = () => screen.getByRole('switch', { name: 'Show changes' });
const banner = () => screen.queryByRole('status', { name: 'Newer revisions' });
const inserted = () => Array.from(article().querySelectorAll('ins'), (el) => el.textContent);
const removed = () => Array.from(article().querySelectorAll('del'), (el) => el.textContent);
const addedBlocks = () =>
  Array.from(article().querySelectorAll('[data-diff-added]'), (el) => el.textContent);

afterEach(() => {
  window.getSelection()?.removeAllRanges();
});

describe('the diff on the review page', () => {
  it('compares the revision in view with the one before it, for a reader without a checkpoint', async () => {
    await openPage(fakeServer({ revisions: 2 }));

    fireEvent.click(diffSwitch());

    await waitFor(() => expect(inserted()).toEqual(['Friday']));
    expect(removed()).toEqual(['Monday']);
    expect(diffSwitch().getAttribute('aria-checked')).toBe('true');
    expect(window.location.search).toBe('?document=plan&revision=2&compare=1');
    const compared = screen.getByRole('group', { name: 'Revisions compared' });
    expect(compared.textContent).toMatch(/^Compare.*Revision 1.*with.*Revision 2/);
    expect(screen.getByText('1 changed paragraph')).toBeTruthy();
  });

  it("loads a removed block's image from the older revision's own images", async () => {
    await openPage(
      fakeServer({
        revisions: 2,
        content: {
          1: '# Plan\n\n![old chart](chart.png)\n\nKept.\n',
          2: '# Plan\n\nKept.\n\nMore.\n\n![new chart](chart.png)\n',
        },
        images: {
          1: { 'chart.png': 'a'.repeat(64) },
          2: { 'chart.png': 'b'.repeat(64) },
        },
      }),
      '/r/r1?document=plan&revision=2&compare=1',
    );

    const old = await screen.findByRole('img', { name: 'old chart' });
    expect(old.getAttribute('src')).toBe(`/api/v1/reviews/r1/images/${'a'.repeat(64)}`);
  });

  it("starts the diff at the reader's checkpoint", async () => {
    await openPage(fakeServer({ revisions: 3, checkpoint: 1 }));

    fireEvent.click(diffSwitch());

    await waitFor(() => expect(window.location.search).toBe('?document=plan&revision=3&compare=1'));
    await waitFor(() => expect(inserted()).toEqual(['Friday']));
    expect(addedBlocks()).toEqual(['A new closing note.']);
    expect(screen.getByText('2 changed paragraphs')).toBeTruthy();
  });

  it('shows the revision in full again when the switch goes off', async () => {
    await openPage(fakeServer({ revisions: 2 }), '/r/r1?document=plan&revision=2&compare=1');
    await waitFor(() => expect(inserted()).toEqual(['Friday']));

    fireEvent.click(diffSwitch());

    await waitFor(() => expect(inserted()).toEqual([]));
    expect(removed()).toEqual([]);
    expect(window.location.search).toBe('?document=plan&revision=2');
  });

  it('keeps the older side before the newer side', async () => {
    await openPage(fakeServer({ revisions: 3 }), '/r/r1?document=plan&revision=2&compare=1');

    fireEvent.click(screen.getByRole('button', { name: /^Older revision: revision 1/ }));
    const list = screen.getByRole('list', { name: 'Revisions' });
    const entry = (n: number) =>
      within(list).getByText(`Revision ${n}`).closest('button') as HTMLButtonElement;

    expect([3, 2, 1].map((n) => entry(n).disabled)).toEqual([true, true, false]);
  });

  it('moves the older side back when the newer side moves to it', async () => {
    await openPage(fakeServer({ revisions: 3 }), '/r/r1?document=plan&revision=3&compare=2');

    fireEvent.click(screen.getByRole('button', { name: /^Newer revision: revision 3/ }));
    const list = screen.getByRole('list', { name: 'Revisions' });
    fireEvent.click(within(list).getByText('Revision 2'));

    await waitFor(() => expect(window.location.search).toBe('?document=plan&revision=2&compare=1'));
  });

  it('says so when the two revisions read the same', async () => {
    await openPage(fakeServer({ revisions: 4 }), '/r/r1?document=plan&revision=4&compare=2');

    expect(await screen.findByText('Revisions 2 and 4 read the same.')).toBeTruthy();
  });

  it('counts the changes in one paragraph as one changed paragraph', async () => {
    await openPage(
      fakeServer({
        revisions: 2,
        content: {
          1: '# Plan\n\nWe ship on Monday, and the team reviews the rollout on Tuesday.\n',
          2: '# Plan\n\nWe ship on Friday, and the team reviews the rollout on Monday.\n',
        },
      }),
      '/r/r1?document=plan&revision=2&compare=1',
    );

    expect(await screen.findByText('1 changed paragraph')).toBeTruthy();
    const changes = new Set(
      Array.from(article().querySelectorAll('[data-diff-change]'), (el) =>
        el.getAttribute('data-diff-change'),
      ),
    );
    expect(changes.size).toBeGreaterThan(1);
  });

  it('scrolls smoothly to a changed paragraph', async () => {
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    await openPage(fakeServer({ revisions: 3 }), '/r/r1?document=plan&revision=3&compare=1');
    await waitFor(() => expect(screen.getByText('2 changed paragraphs')).toBeTruthy());
    scrollBy.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Next change' }));

    expect(scrollBy).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'smooth' }));
    scrollBy.mockRestore();
  });

  it('offers a step when the diff changed only one paragraph', async () => {
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    await openPage(fakeServer({ revisions: 2 }), '/r/r1?document=plan&revision=2&compare=1');
    await waitFor(() => expect(screen.getByText('1 changed paragraph')).toBeTruthy());
    scrollBy.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Next change' }));

    expect(scrollBy).toHaveBeenCalledTimes(1);
    scrollBy.mockRestore();
  });

  it('keeps the switch off for a document with one revision', async () => {
    await openPage(fakeServer({ revisions: 1 }));

    expect((diffSwitch() as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('Mark as reviewed on the review page', () => {
  it('records the revision in view, and shows it as reviewed', async () => {
    const server = fakeServer({ revisions: 3 });
    await openPage(server, '/r/r1?document=plan&revision=2');

    fireEvent.click(screen.getByRole('button', { name: 'Mark as reviewed' }));

    expect(await screen.findByText('Reviewed')).toBeTruthy();
    expect(server.writes).toEqual([
      { url: '/api/v1/reviews/r1/documents/plan/checkpoint', body: { revision: 2 } },
    ]);
    // Revision 3 is newer than the checkpoint, so the list shows the new badge.
    const list = screen.getByRole('navigation', { name: 'Documents in this review' });
    expect(within(list).getByText('New')).toBeTruthy();
  });

  it('records the newer side of a diff', async () => {
    const server = fakeServer({ revisions: 3 });
    await openPage(server, '/r/r1?document=plan&revision=3&compare=1');

    fireEvent.click(screen.getByRole('button', { name: 'Mark as reviewed' }));

    await screen.findByText('Reviewed');
    expect(server.writes[0].body).toEqual({ revision: 3 });
    const list = screen.getByRole('navigation', { name: 'Documents in this review' });
    expect(within(list).getByRole('button', { name: /plan\.md, reviewed/ })).toBeTruthy();
  });

  it('shows as done on a revision before the checkpoint', async () => {
    await openPage(fakeServer({ revisions: 3, checkpoint: 3 }), '/r/r1?document=plan&revision=1');

    expect(screen.getByText('Reviewed')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mark as reviewed' })).toBeNull();
  });
});

describe("the document's card", () => {
  it('holds the controls for the document in view and the banner, apart from the top bar', async () => {
    await openPage(fakeServer({ revisions: 3, checkpoint: 1 }));

    const card = within(screen.getByRole('region', { name: 'org/server / plan.md' }));
    expect(card.getByRole('switch', { name: 'Show changes' })).toBeTruthy();
    expect(card.getByRole('button', { name: /Revision 3 of 3/ })).toBeTruthy();
    expect(card.getByRole('button', { name: 'Mark as reviewed' })).toBeTruthy();
    expect(card.getByRole('status', { name: 'Newer revisions' })).toBeTruthy();
    expect(card.getByRole('article', { name: 'Document' })).toBeTruthy();
    const topBar = within(screen.getByRole('banner'));
    expect(topBar.queryByRole('switch')).toBeNull();
    expect(topBar.queryByRole('button', { name: 'Mark as reviewed' })).toBeNull();
  });
});

describe('the banner about newer revisions', () => {
  it('counts the revisions since the checkpoint and offers their diff', async () => {
    await openPage(fakeServer({ revisions: 3, checkpoint: 1 }));

    expect(banner()?.textContent).toContain(
      '2 new revisions since you marked revision 1 as reviewed.',
    );
    fireEvent.click(within(banner()!).getByRole('button', { name: 'Show the changes' }));

    await waitFor(() => expect(window.location.search).toBe('?document=plan&revision=3&compare=1'));
    await waitFor(() => expect(inserted()).toEqual(['Friday']));
  });

  it('keeps the text in view when a revision arrives, and offers it', async () => {
    const server = fakeServer({ revisions: 1 });
    const stream = await openPage(server);
    await waitFor(() => expect(window.location.search).toBe('?document=plan&revision=1'));

    server.state.revisions = 2;
    stream.send({ v: 1, seq: 7, type: 'revision.published', review: 'r1' });

    await waitFor(() =>
      expect(banner()?.textContent).toContain('Revision 2 arrived while you read.'),
    );
    expect(article().textContent).toContain('Monday');
    fireEvent.click(within(banner()!).getByRole('button', { name: 'Open revision 2' }));
    await waitFor(() => expect(article().textContent).toContain('Friday'));
  });

  it('offers to move the diff to the latest revision, keeping its base', async () => {
    const server = fakeServer({ revisions: 2 });
    const stream = await openPage(server, '/r/r1?document=plan&revision=2&compare=1');
    await waitFor(() => expect(inserted()).toEqual(['Friday']));

    server.state.revisions = 3;
    stream.send({ v: 1, seq: 7, type: 'revision.published', review: 'r1' });
    const offer = await screen.findByRole('button', { name: 'Include the new changes' });
    expect(inserted()).toEqual(['Friday']);
    fireEvent.click(offer);

    await waitFor(() => expect(window.location.search).toBe('?document=plan&revision=3&compare=1'));
  });

  it('offers a diff of only the new changes, from the newer side of the diff in view', async () => {
    const server = fakeServer({ revisions: 2 });
    const stream = await openPage(server, '/r/r1?document=plan&revision=2&compare=1');
    await waitFor(() => expect(inserted()).toEqual(['Friday']));

    server.state.revisions = 3;
    stream.send({ v: 1, seq: 7, type: 'revision.published', review: 'r1' });
    fireEvent.click(await screen.findByRole('button', { name: 'Show only the new changes' }));

    await waitFor(() => expect(window.location.search).toBe('?document=plan&revision=3&compare=2'));
    await waitFor(() => expect(addedBlocks()).toEqual(['A new closing note.']));
    expect(inserted()).toEqual([]);
  });

  it('stays away once dismissed', async () => {
    await openPage(fakeServer({ revisions: 3, checkpoint: 1 }));

    fireEvent.click(within(banner()!).getByRole('button', { name: 'Dismiss' }));

    expect(banner()).toBeNull();
  });

  it('rereads the checkpoints when a revision is marked as reviewed elsewhere', async () => {
    const server = fakeServer({ revisions: 2, checkpoint: 1 });
    const stream = await openPage(server);
    expect(banner()).not.toBeNull();

    server.state.checkpoint = 2;
    stream.send({ v: 1, seq: 8, type: 'revision.reviewed', review: 'r1' });

    await waitFor(() => expect(banner()).toBeNull());
    expect(screen.getByText('Reviewed')).toBeTruthy();
  });
});

describe("the reader's place across revisions", () => {
  /**
   * Lays out each block of the document at one pixel per character of its
   * source position, 10 pixels tall, below sticky bars with no height. The
   * page starts scrolled down by \`start\` pixels, and its scrolls move it.
   */
  function layOut(start: number) {
    let scrolled = start;
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      const position = this.getAttribute('data-src-start');
      if (position === null) return new DOMRect();
      return new DOMRect(0, Number(position) - scrolled, 100, 10);
    });
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation((options) => {
      scrolled += (options as ScrollToOptions).top ?? 0;
    });
    return () => {
      rect.mockRestore();
      scrollBy.mockRestore();
    };
  }

  const paragraph = (text: string) =>
    Array.from(article().querySelectorAll('p')).find((p) => p.textContent?.includes(text));

  it('opens the latest revision at the paragraph the reader was reading', async () => {
    const newer =
      '# Plan\n\nA new opening note.\n\nWe ship on Monday.\n\nThe team reviews the rollout.\n';
    await openPage(
      fakeServer({ revisions: 2, checkpoint: 1, content: { 2: newer } }),
      '/r/r1?document=plan&revision=1',
    );
    // The bars cut the paragraph "We ship on Monday.", 3 pixels below its top.
    const restore = layOut(CONTENT[1].indexOf('We ship') + 3);
    try {
      fireEvent.click(within(banner()!).getByRole('button', { name: 'Open revision 2' }));

      await waitFor(() => expect(article().textContent).toContain('A new opening note.'));
      await waitFor(() => expect(paragraph('We ship')?.getBoundingClientRect().top).toBe(-3));
    } finally {
      restore();
    }
  });

  it('steps down from where the reader is reading, to one line above the next changed paragraph', async () => {
    await openPage(fakeServer({ revisions: 3 }), '/r/r1?document=plan&revision=3&compare=1');
    await waitFor(() => expect(screen.getByText('2 changed paragraphs')).toBeTruthy());
    // The reader reads above "The team reviews the rollout.", below the top
    // of the paragraph with "Friday", and more than two lines above "A new
    // closing note.".
    const restore = layOut(CONTENT[3].indexOf('The team') - 12);
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Next change' }));

      const below = paragraph('A new closing note.')!;
      expect(below.getBoundingClientRect().top).toBeCloseTo(paragraphMargin([below]));
    } finally {
      restore();
    }
  });

  it("turns the diff on at the reader's place, not at the first change", async () => {
    await openPage(fakeServer({ revisions: 3, checkpoint: 1 }), '/r/r1?document=plan&revision=3');
    // The bars cut the paragraph "The team reviews the rollout.", below the first change.
    const restore = layOut(CONTENT[3].indexOf('The team') + 2);
    try {
      fireEvent.click(diffSwitch());

      await waitFor(() => expect(inserted()).toEqual(['Friday']));
      expect(paragraph('The team')?.getBoundingClientRect().top).toBe(-2);
    } finally {
      restore();
    }
  });
});

describe('unsent comments across revisions', () => {
  it('keeps a half-written new comment when the reader opens a newer revision', async () => {
    const server = fakeServer({ revisions: 2 });
    await openPage(server, '/r/r1?document=plan&revision=1');
    select('team reviews');
    const field = await screen.findByLabelText('New comment');
    fireEvent.change(field, { target: { value: 'Who on the team?' } });

    fireEvent.click(screen.getByRole('switch', { name: 'Show changes' }));
    await waitFor(() => expect(inserted()).toEqual(['Friday']));

    expect((screen.getByLabelText('New comment') as HTMLTextAreaElement).value).toBe(
      'Who on the team?',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }));
    await waitFor(() => expect(server.writes).toHaveLength(1));
    // The comment belongs to the revision it was started on.
    expect(server.writes[0].body).toMatchObject({
      revision: 1,
      body: 'Who on the team?',
      anchor: { quote: 'team reviews' },
    });
  });

  it('keeps the active thread open when the reader opens a newer revision with the comment', async () => {
    const entry = (id: string): CommentThread => ({
      id,
      author: { id: 'u-author', name: 'Ada', kind: 'human' },
      body: `Body of ${id}`,
      sentToAgent: false,
      createdAt: PUBLISHED,
      updatedAt: PUBLISHED,
      documentId: 'plan',
      state: 'open',
      anchors: [1, 2].map((revision) => ({
        revision,
        status: 'placed' as const,
        quote: 'rollout',
        prefix: 'The team reviews the ',
        suffix: '.',
      })),
      replies: [
        {
          id: 'r1',
          author: { id: 'u-other', name: 'Olle', kind: 'human' },
          body: 'Body of r1',
          sentToAgent: false,
          createdAt: PUBLISHED,
          updatedAt: PUBLISHED,
        },
      ],
    });
    const server = fakeServer({ revisions: 2, threads: [entry('t1')] });
    await openPage(server, '/r/r1?document=plan&revision=1');
    select('team reviews');
    const field = await screen.findByLabelText('New comment');
    fireEvent.change(field, { target: { value: 'Who on the team?' } });
    const opened = await screen.findByRole('region', { name: /on "rollout"/ });
    fireEvent.click(opened);
    expect(opened.getAttribute('aria-current')).toBe('true');

    fireEvent.click(screen.getByRole('switch', { name: 'Show changes' }));
    await waitFor(() => expect(inserted()).toEqual(['Friday']));

    const card = await screen.findByRole('region', { name: /on "rollout"/ });
    expect(card.getAttribute('aria-current')).toBe('true');
    expect(within(card).getByText('Body of r1')).toBeTruthy();
    expect((screen.getByLabelText('New comment') as HTMLTextAreaElement).value).toBe(
      'Who on the team?',
    );
  });
});

/** Select `text` inside the article, and release the mouse. */
function select(text: string) {
  const walker = document.createTreeWalker(article(), NodeFilter.SHOW_TEXT);
  let node: Text | null = null;
  while (walker.nextNode()) {
    const current = walker.currentNode as Text;
    if (current.data.includes(text)) {
      node = current;
      break;
    }
  }
  const start = node!.data.indexOf(text);
  const range = document.createRange();
  range.setStart(node!, start);
  range.setEnd(node!, start + text.length);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  fireEvent.mouseUp(node!.parentElement!, { button: 0 });
}
