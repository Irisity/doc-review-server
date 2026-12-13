import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { App } from './App';
import { MERMAID_RENDER_DEBOUNCE_MS } from './hooks/useMermaidRenderer';
import type { Review, Revision } from './lib/api';
import { DISPLAY_SETTINGS_KEY } from './lib/display-settings';

// The diagram renderer stands in for Mermaid, so a test can see whether the
// page asked for a diagram without loading the library.
const renderMermaidBlock = vi.hoisted(() =>
  vi.fn(async () => ({ svg: '<svg data-testid="diagram"></svg>' })),
);
vi.mock('./lib/mermaid-renderer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/mermaid-renderer')>()),
  renderMermaidBlock,
}));

// The page must never import Mermaid statically. This file replaces the only
// code that loads it, so any count above zero in mermaidLoads means a static
// import. A plain counter does not use vi.fn, because Vitest clears every spy
// before each test and would erase a call made while the file loads.
const mermaidLoads = vi.hoisted(() => ({ count: 0 }));
vi.mock('mermaid', () => {
  mermaidLoads.count += 1;
  return { default: {} };
});

const REVIEW: Review = {
  id: 'r1',
  title: 'Milestone 2',
  state: 'open',
  owner: { id: 'u-author', name: 'Ada' },
  documents: [
    {
      id: 'plan',
      repository: 'org/server',
      path: '.docs/plans/m2.md',
      revisions: [
        { number: 1, publishedAt: '2026-12-02T09:05:00Z', note: 'First draft' },
        { number: 2, publishedAt: '2026-12-03T10:42:00Z', note: 'Settled the link rules' },
      ],
    },
    {
      id: 'guide',
      repository: 'org/guides',
      path: 'docs/writing.md',
      revisions: [{ number: 1, publishedAt: '2026-12-03T08:00:00Z' }],
    },
    {
      id: 'design',
      repository: 'org/server',
      path: 'docs/design.md',
      revisions: [{ number: 1, publishedAt: '2026-12-03T08:00:00Z' }],
    },
    {
      id: 'readme',
      repository: 'org/server',
      path: 'README',
      revisions: [{ number: 1, publishedAt: '2026-12-03T08:00:00Z' }],
    },
  ],
};

const CONTENT: Record<string, string> = {
  'plan:1': [
    '# The first draft',
    '',
    'See [the notes below](m2.md#open-questions).',
    '',
    '## Open questions',
    '',
    'Nothing settled yet.',
  ].join('\n'),
  'plan:2': [
    '# Phases',
    '',
    'Read [the design](../../docs/design.md#rendering) first.',
    '',
    'Also see [a file elsewhere](../../scripts/build.sh) and [the readme](../../README#usage).',
    '',
    'Jump to [the notes below](m2.md#open-questions), [a missing section](../../docs/design.md#open-questions) or [a design line](../../docs/design.md:6).',
    '',
    '## Open questions',
    '',
    'Several.',
    '',
    '## Root',
    '',
    '## Outline heading',
  ].join('\n'),
  'design:1': [
    '# Design',
    '',
    '## Rendering',
    '',
    'The browser draws diagrams.',
    '',
    '## Later',
    '',
    'See [the build script](../scripts/build.sh).',
  ].join('\n'),
  'readme:1': [
    '# Read me',
    '',
    '## Usage',
    '',
    'Run it.',
    '',
    '![The logo](logo.png) ![Not uploaded](missing.png)',
  ].join('\n'),
  'guide:1': [
    '# Writing',
    '',
    '```mermaid',
    'graph TD',
    '  A --> B',
    '```',
    '',
    '[Jump](writing.md#afterwards)',
    '',
    '## Afterwards',
    '',
    'The end.',
  ].join('\n'),
};

/** The image that each image path of a revision names, by `<document id>:<number>`. */
const IMAGES: Record<string, Record<string, string>> = {
  'readme:1': { 'logo.png': 'a'.repeat(64) },
};

/** A server that knows REVIEW, CONTENT and IMAGES, and records every request. */
function fakeServer() {
  const requests: string[] = [];
  const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    requests.push(url);
    if (url === '/api/v1/reviews/r1') return Response.json(REVIEW);
    const match = /^\/api\/v1\/reviews\/r1\/documents\/(\w+)\/revisions\/(\d+)$/.exec(url);
    const content = match && CONTENT[`${match[1]}:${match[2]}`];
    if (content === undefined || content === null) {
      return Response.json(
        { title: 'Not found', detail: 'No such revision exists.' },
        { status: 404 },
      );
    }
    const document = REVIEW.documents.find((d) => d.id === match![1])!;
    const summary = document.revisions.find((r) => r.number === Number(match![2]))!;
    const images = IMAGES[`${match![1]}:${match![2]}`] ?? {};
    return Response.json({ ...summary, content, images, sha256: 'x' } satisfies Revision & {
      sha256: string;
    });
  });
  return { fetchFn: fetchFn as unknown as typeof fetch, requests };
}

function openPage(path: string, container?: HTMLElement) {
  window.history.replaceState(null, '', path);
  const server = fakeServer();
  render(<App fetchFn={server.fetchFn} />, container && { container });
  return server;
}

const article = () => screen.getByRole('article', { name: 'Document' });

// Spies on the calls that move the page, which the setup file stubs out.
let scrollIntoView: MockInstance<typeof Element.prototype.scrollIntoView>;
let scrollTo: MockInstance<typeof window.scrollTo>;
/**
 * The elements the page scrolled to the top of the window, in order. The
 * outline also scrolls its own active entry into view, with another `block`.
 */
const scrolledTo = () =>
  (scrollIntoView.mock.contexts as Element[]).filter(
    (_, call) => (scrollIntoView.mock.calls[call][0] as ScrollIntoViewOptions)?.block === 'start',
  );

beforeEach(() => {
  renderMermaidBlock.mockClear();
  scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView');
  scrollTo = vi.spyOn(window, 'scrollTo');
});

afterEach(() => {
  scrollIntoView.mockRestore();
  scrollTo.mockRestore();
  vi.useRealTimers();
});

describe('the review page', () => {
  it("shows the first document's latest revision when the address names no document", async () => {
    const historyLength = window.history.length;
    openPage('/r/r1');
    expect(await screen.findByRole('heading', { name: 'Phases' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Revision 2 of 2/ })).toBeTruthy();
    // The page names the document and revision it shows, without a new history entry.
    await waitFor(() => expect(window.location.search).toBe('?document=plan&revision=2'));
    expect(window.history.length).toBe(historyLength);
  });

  it('loads each uploaded image from its address under the review, and leaves the others as written', async () => {
    openPage('/r/r1?document=readme&revision=1');

    const logo = await screen.findByRole('img', { name: 'The logo' });
    expect(logo.getAttribute('src')).toBe(`/api/v1/reviews/r1/images/${'a'.repeat(64)}`);
    expect(screen.getByRole('img', { name: 'Not uploaded' }).getAttribute('src')).toBe(
      'missing.png',
    );
  });

  it('renders a local image as written when an older server sends no images', async () => {
    window.history.replaceState(null, '', '/r/r1?document=readme&revision=1');
    const server = fakeServer();
    const olderServer = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await server.fetchFn(input, init);
      const body = (await response.json()) as Record<string, unknown>;
      delete body.images;
      return Response.json(body, { status: response.status });
    }) as typeof fetch;
    render(<App fetchFn={olderServer} />);

    const logo = await screen.findByRole('img', { name: 'The logo' });
    expect(logo.getAttribute('src')).toBe('logo.png');
  });

  it('loads an older revision that the reader picks', async () => {
    openPage('/r/r1');
    await screen.findByRole('heading', { name: 'Phases' });
    fireEvent.click(screen.getByRole('button', { name: /Revision 2 of 2/ }));
    const revisions = within(screen.getByRole('list', { name: 'Revisions' }));
    expect(revisions.getByRole('button', { name: /Revision 2/ }).getAttribute('aria-current')).toBe(
      'true',
    );
    expect(revisions.getByRole('button', { name: /Revision 1/ }).hasAttribute('aria-current')).toBe(
      false,
    );
    fireEvent.click(revisions.getByRole('button', { name: /Revision 1/ }));
    expect(await screen.findByRole('heading', { name: 'The first draft' })).toBeTruthy();
    expect(window.location.search).toBe('?document=plan&revision=1');
    expect(screen.getByText(/You're reading an older revision/)).toBeTruthy();
  });

  it('names the latest revision in the address when the reader goes back to it', async () => {
    openPage('/r/r1?document=plan&revision=1');
    await screen.findByRole('heading', { name: 'The first draft' });
    fireEvent.click(screen.getByRole('button', { name: 'Go to the latest revision' }));
    expect(await screen.findByRole('heading', { name: 'Phases' })).toBeTruthy();
    expect(window.location.search).toBe('?document=plan&revision=2');
  });

  it('opens the document the reader picks in the document list', async () => {
    openPage('/r/r1');
    await screen.findByRole('heading', { name: 'Phases' });
    const list = screen.getByRole('navigation', { name: 'Documents in this review' });
    fireEvent.click(within(list).getByRole('button', { name: /writing\.md/ }));
    expect(await screen.findByRole('heading', { name: 'Writing' })).toBeTruthy();
    expect(window.location.search).toBe('?document=guide&revision=1');
  });

  it('steps through the documents in the order the list shows them', async () => {
    openPage('/r/r1');
    await screen.findByRole('heading', { name: 'Phases' });
    expect(screen.getByText('Document 1 of 4')).toBeTruthy();
    // The list groups org/server's documents first, so design.md follows the plan.
    fireEvent.click(screen.getByRole('button', { name: 'Next document' }));
    expect(await screen.findByRole('heading', { name: 'Design' })).toBeTruthy();
    expect(screen.getByText('Document 2 of 4')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Previous document' }));
    expect(await screen.findByRole('heading', { name: 'Phases' })).toBeTruthy();
  });

  it('opens the document a link in the review points to', async () => {
    openPage('/r/r1');
    await screen.findByRole('heading', { name: 'Phases' });
    fireEvent.click(within(article()).getByRole('link', { name: 'the design' }));
    const rendering = await screen.findByRole('heading', { name: 'Rendering' });
    expect(window.location.search).toBe('?document=design&revision=1');
    expect(scrolledTo().at(-1)).toBe(rendering);
  });

  it('opens a document of the review whose name does not end in .md', async () => {
    openPage('/r/r1');
    await screen.findByRole('heading', { name: 'Phases' });
    fireEvent.click(within(article()).getByRole('link', { name: 'the readme' }));
    const usage = await screen.findByRole('heading', { name: 'Usage' });
    expect(window.location.search).toBe('?document=readme&revision=1');
    expect(scrolledTo().at(-1)).toBe(usage);
  });

  it('scrolls to the last block at or before the line a link names', async () => {
    openPage('/r/r1');
    await screen.findByRole('heading', { name: 'Phases' });
    fireEvent.click(within(article()).getByRole('link', { name: 'a design line' }));
    // Line 6 is blank, so the block before it is the paragraph on line 5.
    const paragraph = await screen.findByText('The browser draws diagrams.');
    expect(scrolledTo().at(-1)).toBe(paragraph);
  });

  it('scrolls to a heading that a link in the same document names, on the latest revision', async () => {
    openPage('/r/r1');
    await screen.findByRole('heading', { name: 'Phases' });
    scrollIntoView.mockClear();
    fireEvent.click(within(article()).getByRole('link', { name: 'the notes below' }));
    expect(scrolledTo().at(-1)).toBe(screen.getByRole('heading', { name: 'Open questions' }));
    expect(window.location.search).toBe('?document=plan&revision=2');
  });

  it('keeps the older revision when a link in it names a heading of the same document', async () => {
    openPage('/r/r1?document=plan&revision=1');
    await screen.findByRole('heading', { name: 'The first draft' });
    scrollIntoView.mockClear();
    fireEvent.click(within(article()).getByRole('link', { name: 'the notes below' }));
    await waitFor(() => expect(scrolledTo()).toHaveLength(1));
    expect(scrolledTo()[0]).toBe(screen.getByRole('heading', { name: 'Open questions' }));
    expect(window.location.search).toBe('?document=plan&revision=1');
    expect(screen.getByRole('heading', { name: 'The first draft' })).toBeTruthy();
  });

  it('explains a link to a file the review does not hold, and stays on the document', async () => {
    openPage('/r/r1');
    await screen.findByRole('heading', { name: 'Phases' });
    fireEvent.click(within(article()).getByRole('link', { name: 'a file elsewhere' }));
    expect(screen.getByRole('status').textContent).toContain(
      "scripts/build.sh isn't part of this review",
    );
    expect(screen.getByRole('heading', { name: 'Phases' })).toBeTruthy();
  });

  it('applies the font and theme the reader picks, and keeps them for the next visit', async () => {
    openPage('/r/r1');
    await screen.findByRole('heading', { name: 'Phases' });
    fireEvent.click(screen.getByRole('button', { name: /Display/ }));
    fireEvent.click(screen.getByRole('radio', { name: /Manrope/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(document.documentElement.dataset.font).toBe('manrope');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(JSON.parse(window.localStorage.getItem(DISPLAY_SETTINGS_KEY)!)).toEqual({
      font: 'manrope',
      theme: 'dark',
    });
  });

  it('starts with the settings the browser kept', async () => {
    window.localStorage.setItem(
      DISPLAY_SETTINGS_KEY,
      JSON.stringify({ font: 'inter', theme: 'dark' }),
    );
    openPage('/r/r1');
    await screen.findByRole('heading', { name: 'Phases' });
    expect(document.documentElement.dataset.font).toBe('inter');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('draws diagrams only for a document that has one', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    openPage('/r/r1');
    await screen.findByRole('heading', { name: 'Phases' });
    // The renderer waits a moment before it draws, so give it the time.
    await act(() => vi.advanceTimersByTimeAsync(MERMAID_RENDER_DEBOUNCE_MS + 1));
    expect(renderMermaidBlock).not.toHaveBeenCalled();
    expect(mermaidLoads.count).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: /writing\.md/ }));
    expect(await screen.findByTestId('diagram')).toBeTruthy();
    expect(renderMermaidBlock).toHaveBeenCalledWith('graph TD\n  A --> B', 'default');
  });

  describe('when a diagram arrives after a link scrolled to a heading below it', () => {
    async function openGuideAtItsLastHeading() {
      let drawDiagram: (result: { svg: string }) => void = () => {};
      renderMermaidBlock.mockImplementationOnce(
        () => new Promise((resolve) => (drawDiagram = resolve)),
      );
      openPage('/r/r1?document=guide&revision=1');
      await screen.findByRole('heading', { name: 'Writing' });
      fireEvent.click(within(article()).getByRole('link', { name: 'Jump' }));
      expect(scrolledTo().at(-1)).toBe(screen.getByRole('heading', { name: 'Afterwards' }));
      scrollIntoView.mockClear();
      // The renderer asks for the diagram after its debounce, and the test holds the answer.
      await waitFor(() => expect(renderMermaidBlock).toHaveBeenCalled());
      return async () => {
        await act(async () => drawDiagram({ svg: '<svg data-testid="diagram"></svg>' }));
        await screen.findByTestId('diagram');
      };
    }

    it('scrolls to the heading again, because the diagram moved it', async () => {
      const arrive = await openGuideAtItsLastHeading();
      await arrive();
      // The diagram replaced the article's HTML, so the heading is a new element.
      expect(scrolledTo()).toHaveLength(1);
      expect(scrolledTo()[0]).toBe(screen.getByRole('heading', { name: 'Afterwards' }));
    });

    it('stays where the reader scrolled to, when the reader scrolled first', async () => {
      const arrive = await openGuideAtItsLastHeading();
      fireEvent.wheel(window);
      await arrive();
      expect(scrolledTo()).toHaveLength(0);
    });
  });

  it('says so when the review does not exist', async () => {
    openPage('/r/missing');
    expect(await screen.findByText(/No review has this link/)).toBeTruthy();
  });

  it('says so when the revision in the address does not exist', async () => {
    openPage('/r/r1?document=plan&revision=7');
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('This document has no revision 7.');

    fireEvent.click(
      within(screen.getByRole('alert')).getByRole('button', { name: 'Go to the latest revision' }),
    );
    expect(await screen.findByRole('heading', { name: 'Phases' })).toBeTruthy();
    expect(window.location.search).toBe('?document=plan&revision=2');
  });

  it('says so, and offers the first document, when the address names a document the review lacks', async () => {
    openPage('/r/r1?document=gone');
    expect(await screen.findByText('This review has no such document.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: "Open the review's first document" }));
    expect(await screen.findByRole('heading', { name: 'Phases' })).toBeTruthy();
    expect(window.location.search).toBe('?document=plan&revision=2');
  });

  it('empties the outline when the revision in the address fails to load', async () => {
    openPage('/r/r1');
    await screen.findByRole('heading', { name: 'Phases' });
    await waitFor(() =>
      expect(
        within(screen.getByRole('navigation', { name: 'Outline' })).getAllByRole('button'),
      ).toHaveLength(4),
    );

    act(() => {
      window.history.pushState(null, '', '/r/r1?document=plan&revision=7');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await screen.findByRole('alert');
    expect(screen.queryByRole('navigation', { name: 'Outline' })).toBeNull();
    expect(screen.getByText('No headings')).toBeTruthy();
  });

  it('lists the headings of the document in the outline, and scrolls to the one the reader clicks', async () => {
    openPage('/r/r1');
    await screen.findByRole('heading', { name: 'Phases' });
    const outline = within(screen.getByRole('navigation', { name: 'Outline' }));
    await waitFor(() => expect(outline.getAllByRole('button')).toHaveLength(4));
    expect(outline.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Phases',
      'Open questions',
      'Root',
      'Outline heading',
    ]);
    fireEvent.click(outline.getByRole('button', { name: 'Open questions' }));
    expect(scrolledTo().at(-1)).toBe(screen.getByRole('heading', { name: 'Open questions' }));
  });

  it('reaches a heading whose name matches an id the page itself uses', async () => {
    const pageHtml = readFileSync(resolve(__dirname, '../index.html'), 'utf8');
    const rootId = /<div id="([^"]+)"><\/div>/.exec(pageHtml)![1];
    const root = document.createElement('div');
    root.id = rootId;
    document.body.append(root);
    openPage('/r/r1', root);
    await screen.findByRole('heading', { name: 'Phases' });
    const outline = within(screen.getByRole('navigation', { name: 'Outline' }));
    await waitFor(() => expect(outline.getAllByRole('button')).toHaveLength(4));
    for (const name of ['Root', 'Outline heading']) {
      const heading = within(article()).getByRole('heading', { name });
      expect(heading.id).toBe(name.toLowerCase().replace(' ', '-'));
      fireEvent.click(outline.getByRole('button', { name }));
      expect(scrolledTo().at(-1)).toBe(heading);
    }
  });

  it('hides and shows the side panel', async () => {
    openPage('/r/r1');
    await screen.findByRole('heading', { name: 'Phases' });
    fireEvent.click(screen.getByRole('button', { name: 'Hide the side panel' }));
    expect(screen.queryByRole('complementary', { name: 'Documents and outline' })).toBeNull();
    const show = screen.getByRole('button', { name: 'Show the side panel' });
    expect(show.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(show);
    expect(screen.getByRole('complementary', { name: 'Documents and outline' })).toBeTruthy();
  });

  it("moves the focus past the side panel to the document's name", async () => {
    openPage('/r/r1');
    await screen.findByRole('heading', { name: 'Phases' });

    fireEvent.click(screen.getByRole('button', { name: 'Skip to the document' }));

    expect(window.document.activeElement).toBe(
      screen.getByRole('heading', { name: 'org/server / .docs / plans / m2.md' }),
    );
  });

  it('says so when the server cannot be reached', async () => {
    window.history.replaceState(null, '', '/r/r1');
    const unreachable = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    render(<App fetchFn={unreachable as unknown as typeof fetch} />);
    expect(await screen.findByText(/cannot be reached/)).toBeTruthy();
  });

  it('follows the Back button to the document shown before', async () => {
    openPage('/r/r1');
    await screen.findByRole('heading', { name: 'Phases' });
    fireEvent.click(screen.getByRole('button', { name: /writing\.md/ }));
    await screen.findByRole('heading', { name: 'Writing' });
    act(() => {
      window.history.back();
    });
    await waitFor(() => expect(window.location.search).toBe('?document=plan&revision=2'));
    expect(await screen.findByRole('heading', { name: 'Phases' })).toBeTruthy();
  });

  it("starts the document that Back restores at the top, not at the last link's target", async () => {
    openPage('/r/r1');
    await screen.findByRole('heading', { name: 'Phases' });
    // The design has no such heading, but the plan has one with this name.
    fireEvent.click(within(article()).getByRole('link', { name: 'a missing section' }));
    await screen.findByRole('heading', { name: 'Rendering' });
    scrollIntoView.mockClear();
    scrollTo.mockClear();
    act(() => {
      window.history.back();
    });
    await screen.findByRole('heading', { name: 'Phases' });
    expect(scrolledTo()).toHaveLength(0);
    expect(scrollTo).toHaveBeenCalledWith({ top: 0 });
  });

  it('drops the notice about a link when Back restores another document', async () => {
    openPage('/r/r1');
    await screen.findByRole('heading', { name: 'Phases' });
    fireEvent.click(within(article()).getByRole('link', { name: 'the design' }));
    await screen.findByRole('heading', { name: 'Rendering' });
    fireEvent.click(within(article()).getByRole('link', { name: 'the build script' }));
    expect(screen.getByRole('status').textContent).toContain('scripts/build.sh');
    act(() => {
      window.history.back();
    });
    await screen.findByRole('heading', { name: 'Phases' });
    expect(screen.queryByRole('status')).toBeNull();
  });
});
