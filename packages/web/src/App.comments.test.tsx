import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { fakeEventStreams } from '../test/fake-event-stream';
import type { CommentAnchor, CommentEntry, CommentThread, Review } from './lib/api';

// The diagram renderer stands in for Mermaid, as it does in App.test.tsx, and
// draws every diagram with the two labels Server and Client.
const renderMermaidBlock = vi.hoisted(() =>
  vi.fn(async () => ({
    svg:
      '<svg xmlns="http://www.w3.org/2000/svg">' +
      '<g><text>Server</text></g><g><text>Client</text></g></svg>',
  })),
);
vi.mock('./lib/mermaid-renderer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/mermaid-renderer')>()),
  renderMermaidBlock,
}));

const ME = { id: 'u-me', name: 'Mia' };
const OTHER = { id: 'u-other', name: 'Olle', kind: 'human' as const };
const MINE = { ...ME, kind: 'human' as const };
// The agent acts with the author's user id, so only its kind tells it apart.
const AGENT = { id: 'u-me', name: 'Claude Code', kind: 'agent' as const };

function review(state: Review['state'] = 'open', id = 'r1'): Review {
  return {
    id,
    title: 'Milestone 2',
    state,
    owner: ME,
    documents: [
      {
        id: 'plan',
        repository: 'org/server',
        path: 'plan.md',
        revisions: [
          { number: 1, publishedAt: '2026-12-02T09:05:00Z' },
          { number: 2, publishedAt: '2026-12-03T10:42:00Z' },
        ],
      },
      {
        id: 'guide',
        repository: 'org/server',
        path: 'guide.md',
        revisions: [{ number: 1, publishedAt: '2026-12-03T08:00:00Z' }],
      },
    ],
  };
}

const CONTENT: Record<string, string> = {
  'plan:1': '# Plan\n\nOld words here.\n',
  'plan:2': [
    '# Phases',
    '',
    'First, run the tests.',
    '',
    'Then run the tests again.',
    '',
    'New words here.',
  ].join('\n'),
  'guide:1': '# Guide\n\nRead this.\n',
};

function anchor(overrides: Partial<CommentAnchor> = {}): CommentAnchor {
  return { revision: 2, status: 'placed', quote: '', prefix: '', suffix: '', ...overrides };
}

function comment(id: string, author: CommentEntry['author'], body = `Body of ${id}`): CommentEntry {
  return {
    id,
    author,
    body,
    sentToAgent: false,
    createdAt: '2026-12-03T11:00:00Z',
    updatedAt: '2026-12-03T11:00:00Z',
  };
}

function thread(id: string, overrides: Partial<CommentThread> = {}): CommentThread {
  return {
    ...comment(id, MINE),
    documentId: 'plan',
    state: 'open',
    anchors: [anchor({ quote: 'New words', suffix: ' here.' })],
    replies: [],
    ...overrides,
  };
}

interface Sent {
  method: string;
  url: string;
  contentType: string | null;
  body: unknown;
}

/**
 * A server that answers the page's reads from `state` and records every
 * write. `answer` may replace the answer to a write. The server also holds a
 * second review, r2, whose comments come from `state.otherThreads`.
 */
function fakeServer(options: {
  threads?: CommentThread[];
  reviewState?: Review['state'];
  answer?: (write: Sent) => Response | undefined;
  /** Replaces the text of revisions, keyed as `CONTENT` is, such as `plan:2`. */
  content?: Record<string, string>;
  /** Holds back the answer to the numbered read of the comments, counted from 1. */
  delay?: (read: number) => Promise<void> | undefined;
  /** Holds back the answer to a write until the returned promise settles. */
  holdWrite?: (write: Sent) => Promise<void> | undefined;
}) {
  const state = { threads: options.threads ?? [], otherThreads: [] as CommentThread[] };
  const writes: Sent[] = [];
  let commentReads = 0;
  let otherReads = 0;
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (method !== 'GET') {
      const write: Sent = {
        method,
        url,
        contentType: new Headers(init?.headers).get('content-type'),
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      };
      writes.push(write);
      await options.holdWrite?.(write);
      const answer = options.answer?.(write);
      if (answer) return answer;
      if (method === 'DELETE') return new Response(null, { status: 204 });
      return Response.json({ id: 'new' }, { status: 201 });
    }
    if (url === '/api/v1/me') return Response.json(ME);
    if (url === '/api/v1/reviews/r1') return Response.json(review(options.reviewState));
    if (url === '/api/v1/reviews/r2') return Response.json(review(options.reviewState, 'r2'));
    if (url === '/api/v1/reviews/r2/comments') {
      otherReads += 1;
      return Response.json({ threads: state.otherThreads });
    }
    if (url === '/api/v1/reviews/r1/comments') {
      commentReads += 1;
      const threads = state.threads;
      await options.delay?.(commentReads);
      return Response.json({ threads });
    }
    const match = /^\/api\/v1\/reviews\/r[12]\/documents\/(\w+)\/revisions\/(\d+)$/.exec(url);
    const key = match && `${match[1]}:${match[2]}`;
    const content = key && (options.content?.[key] ?? CONTENT[key]);
    if (!match || content === undefined) {
      return Response.json({ title: 'Not found', detail: 'No such thing.' }, { status: 404 });
    }
    return Response.json({ number: Number(match[2]), publishedAt: '', content });
  });
  return {
    fetchFn: fetchFn as unknown as typeof fetch,
    state,
    writes,
    commentReads: () => commentReads,
    otherReads: () => otherReads,
  };
}

async function openPage(server: ReturnType<typeof fakeServer>, path = '/r/r1') {
  window.history.replaceState(null, '', path);
  render(<App fetchFn={server.fetchFn} />);
  await screen.findByRole('article', { name: 'Document' });
  await waitFor(() => expect(server.commentReads()).toBeGreaterThan(0));
}

const article = () => screen.getByRole('article', { name: 'Document' });
const card = (name: RegExp) => screen.getByRole('region', { name });
const findCard = (name: RegExp) => screen.findByRole('region', { name });

/**
 * Find the card named `name`, and click it. A card shows its whole thread,
 * with its forms and actions, only while it is active.
 */
async function openCard(name: RegExp) {
  const found = await findCard(name);
  fireEvent.click(found);
  return found;
}

/** Select `text` inside the article's element that holds it, and release the mouse. */
function select(text: string, occurrence = 0) {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(article(), NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  const holders = nodes.filter((n) => n.data.includes(text));
  const node = holders[occurrence];
  const start = node.data.indexOf(text);
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, start + text.length);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  fireEvent.mouseUp(node.parentElement!, { button: 0 });
}

afterEach(() => {
  window.getSelection()?.removeAllRanges();
});

describe('comments on the review page', () => {
  it('creates a thread on the selected text, with its context and Send to agent ticked', async () => {
    const server = fakeServer({});
    await openPage(server);
    await screen.findByRole('heading', { name: 'Phases' });

    select('the tests', 1);
    const field = await screen.findByLabelText('New comment');
    expect((screen.getByLabelText('Send to agent') as HTMLInputElement).checked).toBe(true);
    fireEvent.change(field, { target: { value: 'Why twice?' } });
    const reads = server.commentReads();
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }));

    await waitFor(() => expect(server.writes).toHaveLength(1));
    const fullText = article().textContent!;
    const offset = fullText.indexOf('Then run the tests') + 'Then run '.length;
    expect(server.writes[0]).toEqual({
      method: 'POST',
      url: '/api/v1/reviews/r1/comments',
      contentType: 'application/json',
      body: {
        documentId: 'plan',
        revision: 2,
        body: 'Why twice?',
        sentToAgent: true,
        anchor: {
          quote: 'the tests',
          prefix: fullText.slice(Math.max(0, offset - 40), offset),
          suffix: fullText.slice(offset + 'the tests'.length).slice(0, 40),
          offset,
        },
      },
    });
    // The page reloads the threads and closes the form.
    await waitFor(() => expect(server.commentReads()).toBe(reads + 1));
    await waitFor(() => expect(screen.queryByLabelText('New comment')).toBeNull());
  });

  it('focuses the new comment field without letting the browser scroll to it', async () => {
    // A browser scrolls a field it focuses into view. The form starts at the
    // top of the rail, so a plain focus would scroll the page away from the
    // selection before the form moves beside it.
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    try {
      const server = fakeServer({});
      await openPage(server);
      select('New words');
      const field = await screen.findByLabelText('New comment');
      await waitFor(() => expect(document.activeElement).toBe(field));
      const fieldFocus = focus.mock.contexts.flatMap((element, i) =>
        element === field ? [focus.mock.calls[i]] : [],
      );
      expect(fieldFocus).toEqual([[{ preventScroll: true }]]);
    } finally {
      focus.mockRestore();
    }
  });

  it('copies the quote from the new comment form and keeps the form open', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    try {
      const server = fakeServer({});
      await openPage(server);
      select('New words');
      await screen.findByLabelText('New comment');
      // A browser empties the document's selection when the form's field
      // takes the focus, so the release after the click finds no selection.
      window.getSelection()!.removeAllRanges();

      const button = screen.getByRole('button', { name: 'Copy quote' });
      fireEvent.mouseUp(button, { button: 0 });
      fireEvent.click(button);

      await screen.findByRole('button', { name: 'Copied' });
      expect(writeText).toHaveBeenCalledWith('New words');
      expect(screen.getByLabelText('New comment')).toBeTruthy();
    } finally {
      Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('sends the comment to the agent unticked when the reader unticks it', async () => {
    const server = fakeServer({});
    await openPage(server);
    select('New words');
    fireEvent.change(await screen.findByLabelText('New comment'), { target: { value: 'Hm.' } });
    fireEvent.click(screen.getByLabelText('Send to agent'));
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }));
    await waitFor(() => expect(server.writes).toHaveLength(1));
    expect((server.writes[0].body as { sentToAgent: boolean }).sentToAgent).toBe(false);
  });

  it('highlights a repeated quote where its context matches, not where its offset points', async () => {
    const server = fakeServer({
      threads: [
        thread('t1', {
          anchors: [
            // The start points at the first copy of the quote, and the context at the second.
            anchor({ quote: 'run the tests', prefix: 'Then ', suffix: ' again.', start: 14 }),
          ],
        }),
      ],
    });
    await openPage(server);
    await waitFor(() =>
      expect(article().querySelector('mark[data-comment-ids="t1"]')).not.toBeNull(),
    );
    const mark = article().querySelector('mark[data-comment-ids="t1"]')!;
    expect(mark.textContent).toBe('run the tests');
    expect(mark.closest('p')!.textContent).toBe('Then run the tests again.');
    expect(await findCard(/Comment by Mia on "run the tests"/)).toBeTruthy();
  });

  describe('on a diagram', () => {
    const WITH_DIAGRAM = {
      'plan:2': '# Phases\n\n```mermaid\ngraph TD\n  A[Server] --> B[Client]\n```\n\nAfter.',
    };

    async function openDiagramPage(threads: CommentThread[] = []) {
      const server = fakeServer({ threads, content: WITH_DIAGRAM });
      await openPage(server);
      // The page draws the diagram a moment after it shows the text.
      await waitFor(() => expect(article().querySelector('svg text')).not.toBeNull());
      return server;
    }

    it('sends the diagram index when the reader comments on a label', async () => {
      const server = await openDiagramPage();

      select('Server');
      fireEvent.change(await screen.findByLabelText('New comment'), {
        target: { value: 'Rename this?' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Comment' }));

      await waitFor(() => expect(server.writes).toHaveLength(1));
      expect(server.writes[0].body).toMatchObject({
        documentId: 'plan',
        revision: 2,
        anchor: { quote: 'Server', diagramIndex: 0 },
      });
    });

    it('marks the label of the diagram that a thread names', async () => {
      await openDiagramPage([
        thread('t1', { anchors: [anchor({ quote: 'Server', diagramIndex: 0 })] }),
      ]);

      await waitFor(() =>
        expect(article().querySelector('svg text[data-comment-ids="t1"]')?.textContent).toBe(
          'Server',
        ),
      );
      expect(await findCard(/Comment by Mia on "Server"/)).toBeTruthy();
    });
  });

  it('shows only the threads anchored on the revision in view', async () => {
    const server = fakeServer({
      threads: [
        thread('old-only', { anchors: [anchor({ revision: 1, quote: 'Old words' })] }),
        thread('both', {
          anchors: [anchor({ revision: 1, quote: 'Old words' }), anchor({ quote: 'New words' })],
        }),
      ],
    });
    await openPage(server, '/r/r1?document=plan&revision=1');
    await screen.findByRole('heading', { name: 'Plan' });
    await waitFor(() =>
      expect(screen.getAllByRole('region', { name: /Comment by Mia on "Old words"/ })).toHaveLength(
        2,
      ),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Go to the latest revision' }));
    await screen.findByRole('heading', { name: 'Phases' });
    await waitFor(() =>
      expect(screen.getAllByRole('region', { name: /Comment by/ })).toHaveLength(1),
    );
    expect(article().querySelector('[data-comment-ids="old-only"]')).toBeNull();
  });

  it('lists an orphaned thread under the document with its original quote, unhighlighted', async () => {
    const server = fakeServer({
      threads: [
        thread('gone', {
          anchors: [
            anchor({ revision: 1, quote: 'Old words' }),
            anchor({ status: 'orphaned', quote: 'Old words' }),
          ],
        }),
      ],
    });
    await openPage(server);
    const list = await screen.findByRole('region', {
      name: 'Comments on text that this revision no longer has',
    });
    expect(within(list).getByRole('region', { name: /on "Old words"/ })).toBeTruthy();
    expect(article().querySelector('[data-comment-ids]')).toBeNull();
    expect(
      within(screen.getByRole('complementary', { name: 'Comments' })).queryByRole('region'),
    ).toBeNull();
  });

  it("shows a comment's original quote, and that it moved, once its quote changed", async () => {
    const server = fakeServer({
      threads: [
        thread('moved', {
          anchors: [
            anchor({ revision: 1, quote: 'Old words' }),
            anchor({ status: 'moved', quote: 'New words' }),
          ],
        }),
        thread('same', {
          anchors: [
            anchor({ revision: 1, quote: 'run the tests' }),
            anchor({ quote: 'run the tests', suffix: ' first.' }),
          ],
        }),
      ],
    });
    await openPage(server);
    const moved = await findCard(/on "New words"/);
    expect(within(moved).getByText('Old words')).toBeTruthy();
    expect(within(moved).getByText(/Originally on/)).toBeTruthy();
    expect(within(moved).getByText('Moved')).toBeTruthy();
    const same = card(/on "run the tests"/);
    expect(within(same).queryByText(/Originally on/)).toBeNull();
    expect(within(same).queryByText('Moved')).toBeNull();
  });

  describe('Send to agent on a reply', () => {
    async function replyBox(t: CommentThread) {
      const server = fakeServer({ threads: [t] });
      await openPage(server);
      const thread = await openCard(/on "New words"/);
      fireEvent.click(within(thread).getByRole('button', { name: 'Reply' }));
      return {
        server,
        thread,
        field: within(thread).getByLabelText('Reply'),
        box: within(thread).getByLabelText('Send to agent') as HTMLInputElement,
      };
    }

    it("starts ticked on a reply that directly follows the agent's message", async () => {
      const { box } = await replyBox(thread('t1', { replies: [comment('r1', AGENT)] }));
      expect(box.checked).toBe(true);
    });

    it('starts unticked on a reply after a person, and @agent ticks it', async () => {
      const {
        server,
        thread: card,
        field,
        box,
      } = await replyBox(thread('t1', { replies: [comment('r1', AGENT), comment('r2', OTHER)] }));
      expect(box.checked).toBe(false);
      fireEvent.change(field, { target: { value: 'What do you think, @agent?' } });
      expect(box.checked).toBe(true);

      fireEvent.click(within(card).getAllByRole('button', { name: 'Reply' }).at(-1)!);
      await waitFor(() => expect(server.writes).toHaveLength(1));
      expect(server.writes[0]).toEqual({
        method: 'POST',
        url: '/api/v1/comments/t1/replies',
        contentType: 'application/json',
        body: { body: 'What do you think, @agent?', sentToAgent: true },
      });
    });
  });

  it('offers Edit and Delete only on my own comments that nobody has replied after', async () => {
    const server = fakeServer({
      threads: [
        thread('replied', {
          anchors: [anchor({ quote: 'run the tests', suffix: ' first.' })],
          replies: [comment('theirs', OTHER), comment('my-last', MINE)],
        }),
        thread('lonely', { anchors: [anchor({ quote: 'New words' })] }),
        thread('agents', {
          author: AGENT,
          anchors: [anchor({ quote: 'Then' })],
        }),
      ],
    });
    await openPage(server);
    const replied = await openCard(/on "run the tests"/);
    // Of three comments, only my reply at the end can change.
    expect(within(replied).getAllByRole('button', { name: 'Edit' })).toHaveLength(1);
    expect(within(replied).getAllByRole('button', { name: 'Delete' })).toHaveLength(1);
    expect(within(replied).getByText('Body of my-last').parentElement!.textContent).toContain(
      'Edit',
    );
    const lonely = await openCard(/on "New words"/);
    expect(within(lonely).getByRole('button', { name: 'Edit' })).toBeTruthy();
    const agents = await openCard(/on "Then"/);
    expect(within(agents).queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(within(agents).queryByRole('button', { name: 'Delete' })).toBeNull();
  });

  it('edits and deletes my comment with JSON bodies, and reloads the threads', async () => {
    const server = fakeServer({ threads: [thread('t1')] });
    await openPage(server);
    const t1 = await openCard(/on "New words"/);
    fireEvent.click(within(t1).getByRole('button', { name: 'Edit' }));
    fireEvent.change(within(t1).getByLabelText('Edit comment'), {
      target: { value: 'Better words' },
    });
    fireEvent.click(within(t1).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(server.writes).toHaveLength(1));
    expect(server.writes[0]).toEqual({
      method: 'PATCH',
      url: '/api/v1/comments/t1',
      contentType: 'application/json',
      body: { body: 'Better words' },
    });

    const reads = server.commentReads();
    fireEvent.click(within(t1).getByRole('button', { name: 'Delete' }));
    fireEvent.click(within(t1).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(server.writes).toHaveLength(2));
    expect(server.writes[1]).toEqual({
      method: 'DELETE',
      url: '/api/v1/comments/t1',
      contentType: 'application/json',
      body: {},
    });
    await waitFor(() => expect(server.commentReads()).toBe(reads + 1));
  });

  it('resolves a thread, and reopens it from the resolved threads', async () => {
    const server = fakeServer({ threads: [thread('t1')] });
    await openPage(server);
    const t1 = await openCard(/on "New words"/);
    server.state.threads = [thread('t1', { state: 'resolved', resolvedBy: OTHER })];
    fireEvent.click(within(t1).getByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(server.writes).toHaveLength(1));
    expect(server.writes[0]).toMatchObject({
      method: 'POST',
      url: '/api/v1/comments/t1/resolve',
      contentType: 'application/json',
      body: {},
    });
    // A resolved thread leaves the rail and its highlight goes.
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: /on "New words"/ })).toBeNull(),
    );
    expect(article().querySelector('[data-comment-ids]')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Show resolved (1)' }));
    const resolved = await openCard(/on "New words"/);
    expect(within(resolved).getByText('Resolved by Olle')).toBeTruthy();
    fireEvent.click(within(resolved).getByRole('button', { name: 'Reopen' }));
    await waitFor(() => expect(server.writes).toHaveLength(2));
    expect(server.writes[1]).toMatchObject({
      method: 'POST',
      url: '/api/v1/comments/t1/reopen',
      body: {},
    });
  });

  describe('Resolve changed', () => {
    // Revision 2 of plan.md came out at 10:42.
    const planned = (id: string, createdAt: string): CommentEntry => ({
      ...comment(id, AGENT),
      plannedChange: true,
      createdAt,
    });
    const threads = () => [
      thread('done', { replies: [planned('p1', '2026-12-03T10:00:00Z'), comment('r1', AGENT)] }),
      thread('pending', {
        anchors: [anchor({ quote: 'Then' })],
        replies: [planned('p2', '2026-12-03T11:00:00Z')],
      }),
      thread('answered', {
        anchors: [anchor({ quote: 'First' })],
        replies: [planned('p3', '2026-12-03T10:00:00Z'), comment('r3', OTHER)],
      }),
    ];

    it('resolves only the threads whose planned change the agent has published', async () => {
      const server = fakeServer({ threads: threads() });
      await openPage(server);
      const button = await screen.findByRole('button', { name: 'Resolve changed (1)' });
      const reads = server.commentReads();
      server.state.threads = threads().map((t) =>
        t.id === 'done' ? { ...t, state: 'resolved' as const } : t,
      );
      fireEvent.click(button);
      await waitFor(() => expect(server.commentReads()).toBe(reads + 1));
      expect(server.writes).toEqual([
        expect.objectContaining({ method: 'POST', url: '/api/v1/comments/done/resolve' }),
      ]);
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: /Resolve changed/ })).toBeNull(),
      );
      expect(screen.queryByRole('region', { name: /on "New words"/ })).toBeNull();
      expect(card(/on "Then"/)).toBeTruthy();
    });

    it('says so when a thread fails to resolve', async () => {
      const server = fakeServer({
        threads: threads(),
        answer: () => Response.json({ title: 'Gone', detail: 'No such comment.' }, { status: 404 }),
      });
      await openPage(server);
      fireEvent.click(await screen.findByRole('button', { name: 'Resolve changed (1)' }));
      expect((await screen.findByRole('alert')).textContent).toBe(
        "Some threads weren't resolved. Try again.",
      );
    });
  });

  it('keeps the newest comments when an older read answers last', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const a = thread('a');
    const b = thread('b', { anchors: [anchor({ quote: 'Then' })] });
    const server = fakeServer({
      threads: [a, b],
      // Read 1 loads the page. Read 2 follows the first resolve and answers last.
      delay: (read) => (read === 2 ? gate : undefined),
    });
    await openPage(server);
    const first = await openCard(/on "New words"/);
    const second = card(/on "Then"/);

    server.state.threads = [{ ...a, state: 'resolved' }, b];
    fireEvent.click(within(first).getByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(server.commentReads()).toBe(2));

    server.state.threads = [
      { ...a, state: 'resolved' },
      { ...b, state: 'resolved' },
    ];
    fireEvent.click(second);
    fireEvent.click(within(second).getByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(server.commentReads()).toBe(3));
    await screen.findByRole('button', { name: 'Show resolved (2)' });

    // The older answer arrives last, and it still lists thread b as open.
    await act(async () => release());
    await act(async () => {});
    expect(screen.getByRole('button', { name: 'Show resolved (2)' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: /on "Then"/ })).toBeNull();
  });

  it('keeps the newest comments when the first read of the page answers last', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const server = fakeServer({
      // Read 1 loads the page and answers last. Read 2 follows the new comment.
      delay: (read) => (read === 1 ? gate : undefined),
    });
    await openPage(server);

    select('the tests', 1);
    fireEvent.change(await screen.findByLabelText('New comment'), { target: { value: 'Why?' } });
    server.state.threads = [thread('t1', { anchors: [anchor({ quote: 'the tests' })] })];
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }));
    await waitFor(() => expect(server.commentReads()).toBe(2));
    await findCard(/on "the tests"/);

    // The older answer arrives last, and it lists no threads.
    await act(async () => release());
    await act(async () => {});
    expect(screen.getByRole('region', { name: /on "the tests"/ })).toBeTruthy();
  });

  it('keeps the comments of the review in view when a write for the previous review finishes', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const server = fakeServer({
      threads: [thread('t1')],
      holdWrite: () => gate,
    });
    server.state.otherThreads = [thread('t2', { anchors: [anchor({ quote: 'Then' })] })];
    await openPage(server);
    const first = await openCard(/on "New words"/);
    fireEvent.click(within(first).getByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(server.writes).toHaveLength(1));

    window.history.pushState(null, '', '/r/r2');
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await findCard(/on "Then"/);
    expect(server.otherReads()).toBeGreaterThan(0);

    // The write for r1 answers now, and the page must not reload r1's comments.
    const reads = server.commentReads();
    await act(async () => release());
    await act(async () => {});
    expect(server.commentReads()).toBe(reads);
    expect(screen.getByRole('region', { name: /on "Then"/ })).toBeTruthy();
  });

  it("shows the server's reason when a write fails", async () => {
    const server = fakeServer({
      threads: [thread('t1')],
      answer: () =>
        Response.json(
          { title: 'Comment has replies', detail: 'Someone replied after this comment.' },
          { status: 409 },
        ),
    });
    await openPage(server);
    const t1 = await openCard(/on "New words"/);
    fireEvent.click(within(t1).getByRole('button', { name: 'Edit' }));
    fireEvent.change(within(t1).getByLabelText('Edit comment'), { target: { value: 'Changed' } });
    fireEvent.click(within(t1).getByRole('button', { name: 'Save' }));
    expect((await within(t1).findByRole('alert')).textContent).toBe(
      'Someone replied after this comment.',
    );
    // The draft stays, so the reader can copy it.
    expect((within(t1).getByLabelText('Edit comment') as HTMLTextAreaElement).value).toBe(
      'Changed',
    );
  });

  it('counts each document’s open threads in the document list', async () => {
    const server = fakeServer({
      threads: [
        thread('a'),
        thread('b'),
        thread('c', { state: 'resolved' }),
        thread('d', { documentId: 'guide', anchors: [anchor({ revision: 1, quote: 'Read' })] }),
      ],
    });
    await openPage(server);
    const list = screen.getByRole('navigation', { name: 'Documents in this review' });
    await waitFor(() =>
      expect(within(list).getByRole('button', { name: /plan\.md, 2 open comments/ })).toBeTruthy(),
    );
    expect(within(list).getByRole('button', { name: /guide\.md, 1 open comment$/ })).toBeTruthy();
  });

  it('says when a comment is over the 10 KB limit, before sending it', async () => {
    const server = fakeServer({});
    await openPage(server);
    select('New words');
    const field = await screen.findByLabelText('New comment');
    // 5,200 characters, but 10,400 bytes of UTF-8.
    fireEvent.change(field, { target: { value: 'é'.repeat(5200) } });
    expect(screen.getByText(/over the 10 KB limit/)).toBeTruthy();
    const post = screen.getByRole('button', { name: 'Comment' }) as HTMLButtonElement;
    expect(post.disabled).toBe(true);
    fireEvent.click(post);
    fireEvent.change(field, { target: { value: 'é'.repeat(5000) } });
    expect(screen.queryByText(/over the 10 KB limit/)).toBeNull();
    expect(post.disabled).toBe(false);
    expect(server.writes).toHaveLength(0);
  });

  it('lets a reader resolve threads in a closed review, but shows no forms or other actions', async () => {
    const server = fakeServer({
      reviewState: 'closed',
      threads: [
        thread('t1', {
          replies: [
            { ...comment('r1', AGENT), plannedChange: true, createdAt: '2026-12-03T10:00:00Z' },
          ],
        }),
      ],
    });
    await openPage(server);
    expect(
      within(await findCard(/on "New words"/)).getByRole('button', { name: 'Resolve' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Resolve changed (1)' })).toBeTruthy();
    const t1 = await openCard(/on "New words"/);
    expect(within(t1).getByText('Body of t1')).toBeTruthy();
    expect(within(t1).getByText('Body of r1')).toBeTruthy();
    for (const name of ['Reply', 'Edit', 'Delete']) {
      expect(within(t1).queryByRole('button', { name })).toBeNull();
    }
    select('run the tests');
    await act(async () => {});
    expect(screen.queryByLabelText('New comment')).toBeNull();
    expect(t1.getAttribute('aria-current')).toBe('true');
    expect(within(t1).getByText('Body of r1')).toBeTruthy();

    fireEvent.click(within(t1).getByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(server.writes).toHaveLength(1));
    expect(server.writes[0]).toMatchObject({
      method: 'POST',
      url: '/api/v1/comments/t1/resolve',
    });
  });

  it('names the agent Agent, not the author it acts for', async () => {
    const server = fakeServer({
      threads: [
        thread('t1', { replies: [comment('r1', AGENT)] }),
        thread('t2', {
          anchors: [anchor({ quote: 'Then' })],
          state: 'resolved',
          resolvedBy: AGENT,
        }),
      ],
    });
    await openPage(server);
    const t1 = await openCard(/on "New words"/);
    expect(within(t1).getByText('Body of r1').previousElementSibling!.textContent).toContain(
      'Agent',
    );
    expect(within(t1).queryByText('Claude Code')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show resolved (1)' }));
    const t2 = await findCard(/on "Then"/);
    expect(within(t2).getByText('Resolved by Agent')).toBeTruthy();
  });

  it('renders a comment that holds HTML as text', async () => {
    const body = '<img src=x onerror="alert(1)"><b>bold</b> [link](javascript:alert(1))';
    const server = fakeServer({ threads: [thread('t1', { body })] });
    await openPage(server);
    const t1 = await findCard(/on "New words"/);
    expect(within(t1).getByText(body)).toBeTruthy();
    expect(t1.querySelector('img, b, a')).toBeNull();
  });

  it('activates the thread whose highlight the reader clicks', async () => {
    const server = fakeServer({ threads: [thread('t1')] });
    await openPage(server);
    await findCard(/on "New words"/);
    await waitFor(() =>
      expect(article().querySelector('mark[data-comment-ids="t1"]')).not.toBeNull(),
    );
    fireEvent.click(article().querySelector('mark[data-comment-ids="t1"]')!);
    expect(card(/on "New words"/).getAttribute('aria-current')).toBe('true');
    expect(
      article().querySelector('mark[data-comment-ids="t1"]')!.hasAttribute('data-active'),
    ).toBe(true);
  });

  describe('a card that is not active', () => {
    it('shows its first comment and how many replies it has, and opens on its button', async () => {
      const server = fakeServer({
        threads: [thread('t1', { replies: [comment('r1', AGENT), comment('r2', OTHER)] })],
      });
      await openPage(server);
      const t1 = await findCard(/on "New words"/);
      expect(within(t1).getByText('Body of t1')).toBeTruthy();
      expect(within(t1).queryByText('Body of r1')).toBeNull();
      expect(within(t1).queryByRole('button', { name: 'Reply' })).toBeNull();
      expect(within(t1).queryByRole('button', { name: 'Edit' })).toBeNull();

      fireEvent.click(within(t1).getByRole('button', { name: 'Show 2 replies' }));
      expect(within(t1).getByText('Body of r1')).toBeTruthy();
      expect(within(t1).getByText('Body of r2')).toBeTruthy();
      expect(within(t1).getByRole('button', { name: 'Reply' })).toBeTruthy();
      expect(t1.getAttribute('aria-current')).toBe('true');
      // The button went away as the card opened, so the focus moves to the card.
      expect(document.activeElement).toBe(t1);
    });

    it('resolves from its own Resolve button, and stays collapsed', async () => {
      const server = fakeServer({ threads: [thread('t1', { replies: [comment('r1', AGENT)] })] });
      await openPage(server);
      const t1 = await findCard(/on "New words"/);
      fireEvent.click(within(t1).getByRole('button', { name: 'Resolve' }));
      expect(t1.getAttribute('aria-current')).toBeNull();
      expect(within(t1).queryByText('Body of r1')).toBeNull();
      await waitFor(() => expect(server.writes).toHaveLength(1));
      expect(server.writes[0]).toMatchObject({
        method: 'POST',
        url: '/api/v1/comments/t1/resolve',
      });
    });

    it('stays open while it holds a reply the reader is writing', async () => {
      const server = fakeServer({
        threads: [
          thread('t1', { replies: [comment('r1', AGENT)] }),
          thread('t2', { anchors: [anchor({ quote: 'Then' })] }),
        ],
      });
      await openPage(server);
      const t1 = await openCard(/on "New words"/);
      fireEvent.click(within(t1).getByRole('button', { name: 'Reply' }));
      fireEvent.change(within(t1).getByLabelText('Reply'), { target: { value: 'Half a thought' } });

      await openCard(/on "Then"/);
      expect(t1.getAttribute('aria-current')).toBeNull();
      expect(within(t1).getByText('Body of r1')).toBeTruthy();
      expect((within(t1).getByLabelText('Reply') as HTMLTextAreaElement).value).toBe(
        'Half a thought',
      );
    });
  });

  it('keeps a card open with a reply draft when a selection opens the form for a new comment', async () => {
    const server = fakeServer({
      threads: [
        thread('t1', { anchors: [anchor({ quote: 'Then' })], replies: [comment('r1', AGENT)] }),
      ],
    });
    await openPage(server);
    const t1 = await openCard(/on "Then"/);
    fireEvent.click(within(t1).getByRole('button', { name: 'Reply' }));
    fireEvent.change(within(t1).getByLabelText('Reply'), { target: { value: 'Half a thought' } });

    select('New words');
    await screen.findByLabelText('New comment');
    expect(t1.getAttribute('aria-current')).toBeNull();
    expect(within(t1).getByText('Body of r1')).toBeTruthy();
    expect((within(t1).getByLabelText('Reply') as HTMLTextAreaElement).value).toBe(
      'Half a thought',
    );
  });

  it('collapses the active card when a selection opens the form for a new comment', async () => {
    const server = fakeServer({
      threads: [
        thread('t1', { anchors: [anchor({ quote: 'Then' })], replies: [comment('r1', AGENT)] }),
      ],
    });
    await openPage(server);
    const t1 = await openCard(/on "Then"/);
    expect(within(t1).getByText('Body of r1')).toBeTruthy();

    select('New words');
    await screen.findByLabelText('New comment');
    expect(t1.getAttribute('aria-current')).toBeNull();
    expect(within(t1).queryByText('Body of r1')).toBeNull();
  });

  it('collapses the active card when a reopened review opens the form for an earlier selection', async () => {
    const options: Parameters<typeof fakeServer>[0] = {
      reviewState: 'closed',
      threads: [
        thread('t1', { anchors: [anchor({ quote: 'Then' })], replies: [comment('r1', AGENT)] }),
      ],
    };
    const server = fakeServer(options);
    const events = fakeEventStreams();
    window.history.replaceState(null, '', '/r/r1');
    render(<App fetchFn={server.fetchFn} eventSource={events.EventSource} />);
    await screen.findByRole('article', { name: 'Document' });
    const t1 = await openCard(/on "Then"/);
    expect(within(t1).getByText('Body of r1')).toBeTruthy();

    select('New words');
    await act(async () => {});
    expect(screen.queryByLabelText('New comment')).toBeNull();
    expect(t1.getAttribute('aria-current')).toBe('true');

    options.reviewState = 'open';
    const stream = events.latest();
    stream.open();
    stream.send({ v: 1, seq: 1, type: 'review.reopened', review: 'r1' });
    await screen.findByLabelText('New comment');
    expect(t1.getAttribute('aria-current')).toBeNull();
    expect(within(t1).queryByText('Body of r1')).toBeNull();
  });

  it('scrolls to the form beside the selection, not to where the collapsing card pushed it', async () => {
    const server = fakeServer({
      threads: [
        thread('t1', { anchors: [anchor({ quote: 'Then' })], replies: [comment('r1', AGENT)] }),
      ],
    });
    // jsdom lays nothing out. Thread t1's highlight sits at the top, the
    // selection's 300px down, and its card is 1000px tall while it is open.
    // The page learns a card's new height from a ResizeObserver, which reports
    // here only when the test says so.
    const observers: { report: ResizeObserverCallback; observed: Set<Element> }[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly entry: (typeof observers)[number];
        constructor(report: ResizeObserverCallback) {
          this.entry = { report, observed: new Set() };
          observers.push(this.entry);
        }
        observe(element: Element) {
          this.entry.observed.add(element);
        }
        unobserve(element: Element) {
          this.entry.observed.delete(element);
        }
        disconnect() {
          this.entry.observed.clear();
        }
      },
    );
    const reportResizes = () =>
      act(() => {
        for (const { report, observed } of observers) {
          const entries = [...observed].map((target) => ({ target }) as ResizeObserverEntry);
          if (entries.length > 0) report(entries, {} as ResizeObserver);
        }
      });
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      return new DOMRect(0, this.matches('[data-selection-mark]') ? 300 : 0, 100, 20);
    });
    const height = vi
      .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.querySelector('[aria-current="true"]') ? 1000 : 50;
      });
    const formTops: string[] = [];
    const scrollIntoView = vi
      .spyOn(Element.prototype, 'scrollIntoView')
      .mockImplementation(function (this: Element) {
        if (this.querySelector('[data-comment-form]'))
          formTops.push((this as HTMLElement).style.top);
      });
    try {
      await openPage(server);
      await openCard(/on "Then"/);
      reportResizes();
      select('New words');
      await screen.findByLabelText('New comment');
      await waitFor(() => expect(formTops).toHaveLength(1));
      expect(formTops[0]).toBe('300px');
    } finally {
      rect.mockRestore();
      height.mockRestore();
      scrollIntoView.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('makes a new thread the active one once it is posted', async () => {
    const server = fakeServer({});
    await openPage(server);
    select('New words');
    fireEvent.change(await screen.findByLabelText('New comment'), { target: { value: 'Why?' } });
    // The fake server answers every write with the id "new".
    server.state.threads = [thread('new', { replies: [comment('r1', AGENT)] })];
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }));
    const created = await findCard(/on "New words"/);
    expect(created.getAttribute('aria-current')).toBe('true');
    expect(within(created).getByText('Body of r1')).toBeTruthy();
  });

  describe('scrolling to the text of a clicked card', () => {
    /**
     * Lays out the highlight of thread t1 at `top` pixels from the top of the
     * window, and everything else at 0. Every element is 20px tall, so the
     * top bar and the document's header stick 40px of bars to the top. The
     * page's scrolls go to the returned spy.
     */
    function layOut(top: number) {
      const rect = vi
        .spyOn(Element.prototype, 'getBoundingClientRect')
        .mockImplementation(function (this: Element) {
          const y = this.matches('mark[data-comment-ids="t1"]') ? top : 0;
          return new DOMRect(0, y, 100, 20);
        });
      const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
      return {
        scrollBy,
        restore: () => {
          rect.mockRestore();
          scrollBy.mockRestore();
        },
      };
    }

    async function openWithHighlight() {
      const server = fakeServer({
        threads: [thread('t1'), thread('t2', { anchors: [anchor({ quote: 'Then' })] })],
      });
      await openPage(server);
      await findCard(/on "New words"/);
      await waitFor(() =>
        expect(article().querySelector('mark[data-comment-ids="t1"]')).not.toBeNull(),
      );
    }

    it('scrolls the highlight to just below the bars when it is below the window', async () => {
      const { scrollBy, restore } = layOut(2000);
      try {
        await openWithHighlight();
        fireEvent.click(card(/on "New words"/));
        // The highlight lands 48px below the 40px of bars.
        expect(scrollBy).toHaveBeenCalledWith({ top: 1912, behavior: 'smooth' });
      } finally {
        restore();
      }
    });

    it('scrolls up to a highlight above the window', async () => {
      const { scrollBy, restore } = layOut(-500);
      try {
        await openWithHighlight();
        fireEvent.click(card(/on "New words"/));
        expect(scrollBy).toHaveBeenCalledWith({ top: -588, behavior: 'smooth' });
      } finally {
        restore();
      }
    });

    it('leaves the page in place when the highlight shows already', async () => {
      const { scrollBy, restore } = layOut(300);
      try {
        await openWithHighlight();
        fireEvent.click(card(/on "New words"/));
        expect(card(/on "New words"/).getAttribute('aria-current')).toBe('true');
        expect(scrollBy).not.toHaveBeenCalled();
      } finally {
        restore();
      }
    });

    it('leaves the page in place when the reader clicks the highlight', async () => {
      const { scrollBy, restore } = layOut(2000);
      try {
        await openWithHighlight();
        fireEvent.click(article().querySelector('mark[data-comment-ids="t1"]')!);
        expect(card(/on "New words"/).getAttribute('aria-current')).toBe('true');
        expect(scrollBy).not.toHaveBeenCalled();
      } finally {
        restore();
      }
    });

    it('leaves the page in place on a click inside the active card', async () => {
      const { scrollBy, restore } = layOut(2000);
      try {
        await openWithHighlight();
        fireEvent.click(article().querySelector('mark[data-comment-ids="t1"]')!);
        fireEvent.click(within(card(/on "New words"/)).getByText('Body of t1'));
        expect(scrollBy).not.toHaveBeenCalled();
      } finally {
        restore();
      }
    });
  });
});
