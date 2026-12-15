import type { Page } from '@playwright/test';
import { expect, test, type Agent } from './harness';

// Two reviewers comment in their own browsers, and the agent answers by hand
// with the doc-review tool, as phase 3 of milestone 2 promises.

const PLAN = [
  '# Plan',
  '',
  'The probe runs every thirty seconds.',
  '',
  'Results go to the store.',
  '',
].join('\n');

/** The plan after the agent's edit: a new first paragraph, and the commented word rewritten. */
const PLAN_2 = [
  '# Plan',
  '',
  'This plan covers the probe.',
  '',
  'The probe runs every sixty seconds.',
  '',
  'Results go to the store.',
  '',
].join('\n');

interface Listed {
  threads: {
    id: string;
    state: string;
    latestSeq: number;
    reviewer_text: string;
    anchor: { status: string; quote: string };
    replies: { author: { kind: string }; reviewer_text: string }[];
  }[];
}

async function publish(agent: Agent, ...args: string[]): Promise<string> {
  const published = JSON.parse(await agent.run(['publish', '--json', ...args])) as {
    review: { url: string };
  };
  return new URL(published.review.url).pathname;
}

async function comments(agent: Agent): Promise<Listed> {
  return JSON.parse(await agent.run(['comments', '--json', 'docs/plan.md'])) as Listed;
}

function documentOf(page: Page) {
  return page.getByRole('article', { name: 'Document' });
}

/** Select one word of the document, as a reader does with the mouse, and post a comment on it. */
async function commentOnWord(page: Page, name: string, word: string, text: string): Promise<void> {
  await documentOf(page)
    .getByText(word, { exact: false })
    .first()
    .evaluate((element, target) => {
      // Select exactly the word, then release the mouse the way a reader would.
      const node = [...element.childNodes].find((child) => child.textContent?.includes(target))!;
      const start = node.textContent!.indexOf(target);
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + target.length);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
    }, word);
  const field = page.getByLabel('New comment');
  await expect(field).toBeFocused();
  await expect(page.getByLabel('Send to agent')).toBeChecked();
  await field.fill(text);
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(page.getByRole('region', { name: `Comment by ${name} on "${word}"` })).toBeVisible();
}

test('comments follow their text through a new revision, and the agent answers them', async ({
  agent,
  reviewer,
}) => {
  agent.write('docs/plan.md', PLAN);
  const reviewPath = await publish(agent, 'docs/plan.md');

  // Anna comments on two words.
  const anna = await reviewer('anna');
  await anna.goto(reviewPath);
  await commentOnWord(anna, 'anna', 'thirty', 'Why so often?');
  await commentOnWord(anna, 'anna', 'Results', 'Which results?');
  await expect(documentOf(anna).locator('mark[data-comment-ids]')).toHaveText([
    'thirty',
    'Results',
  ]);

  // Bo sees Anna's threads, can't edit them, and replies without sending to the agent.
  const bo = await reviewer('bo');
  await bo.goto(reviewPath);
  const boThread = bo.getByRole('region', { name: 'Comment by anna on "thirty"' });
  await expect(boThread).toContainText('Why so often?');
  // A card shows its forms and actions only once it is open.
  await boThread.getByRole('button', { name: 'Open the thread' }).click();
  await expect(boThread.getByRole('button', { name: 'Reply' })).toBeVisible();
  await expect(boThread.getByRole('button', { name: 'Edit' })).toHaveCount(0);
  await boThread.getByRole('button', { name: 'Reply' }).click();
  await expect(boThread.getByLabel('Send to agent')).not.toBeChecked();
  await boThread.getByLabel('Reply').fill('It seems a lot to me too.');
  await boThread.getByRole('button', { name: 'Reply' }).last().click();
  await expect(boThread).toContainText('It seems a lot to me too.');

  // The agent lists the threads and answers Anna's with the tool.
  const listed = await comments(agent);
  const thirty = listed.threads.find((thread) => thread.anchor.quote === 'thirty')!;
  const results = listed.threads.find((thread) => thread.anchor.quote === 'Results')!;
  expect(thirty.reviewer_text).toBe('Why so often?');
  await agent.run(
    ['reply', '--seq', String(thirty.latestSeq), thirty.id],
    'It matches the old service. I will make it sixty seconds at the next update.\n',
  );

  // The agent edits the plan, and publishes with a hint for the word it rewrote.
  agent.write('docs/plan.md', PLAN_2);
  agent.write('hints.json', JSON.stringify({ [thirty.id]: { quote: 'sixty' } }));
  await publish(agent, '--anchors', 'hints.json', 'docs/plan.md');

  // Anna opens the new revision. Both comments follow their text.
  await anna.goto(reviewPath);
  await expect(documentOf(anna)).toContainText('This plan covers the probe.');
  await expect(documentOf(anna).locator('mark[data-comment-ids]')).toHaveText(['sixty', 'Results']);
  const moved = anna.getByRole('region', { name: 'Comment by anna on "sixty"' });
  await moved.getByRole('button', { name: 'Show 2 replies' }).click();
  await expect(moved).toContainText('Moved');
  await expect(moved).toContainText('Originally on: thirty');
  await expect(moved).toContainText('It matches the old service.');
  await expect(
    anna.getByRole('region', { name: 'Comment by anna on "Results"' }),
  ).not.toContainText('Moved');

  // The agent resolves the moved thread. Bo sees it resolved, and reopens it.
  await agent.run(['resolve', thirty.id]);
  await bo.goto(reviewPath);
  // The page hides resolved threads until the reader asks for them.
  await bo.getByRole('button', { name: 'Show resolved (1)' }).click();
  const resolved = bo.getByRole('region', { name: 'Comment by anna on "sixty"' });
  await expect(resolved).toContainText('Resolved by Agent');
  await resolved.getByRole('button', { name: 'Reopen' }).click();
  await expect(resolved).not.toContainText('Resolved');

  const after = await comments(agent);
  expect(
    after.threads.map((thread) => [thread.anchor.quote, thread.anchor.status, thread.state]),
  ).toEqual([
    ['sixty', 'moved', 'open'],
    ['Results', 'placed', 'open'],
  ]);
  expect(after.threads[0].replies.map((reply) => reply.author.kind)).toEqual(['human', 'agent']);
  expect(after.threads[1].id).toBe(results.id);
});
