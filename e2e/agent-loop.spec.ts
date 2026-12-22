import { expect, test } from './harness';

// The agent watches a review while a reviewer comments, answers each comment
// as it arrives, updates the document when the author clicks Update the docs,
// and stops when the author closes the review, as phase 4 of milestone 2
// promises. The reviewer reads the update as a diff and marks it as reviewed,
// which reaches the agent too, as phase 5 promises.

const PLAN = '# Plan\n\nThe probe runs every thirty seconds.\n\nResults go to the store.\n';
const PLAN_2 = '# Plan\n\nThe probe runs every sixty seconds.\n\nResults go to the store.\n';

test('the agent answers comments as they arrive, updates on request, and stops at the close', async ({
  agent,
  reviewer,
}) => {
  agent.write('docs/plan.md', PLAN);
  const published = JSON.parse(
    await agent.run(['publish', '--json', '--title', 'Probe interval plan', 'docs/plan.md']),
  ) as { review: { id: string; url: string } };
  const reviewPath = new URL(published.review.url).pathname;

  const author = await reviewer('author');
  await author.goto(reviewPath);
  await expect(author.getByRole('heading', { name: 'Probe interval plan' })).toBeVisible();
  await expect(author.getByText(/^Agent not watching since/)).toBeVisible();

  const watch = agent.watch('docs/plan.md');
  await expect(author.getByText(/^Agent watching since/)).toBeVisible();

  // Anna comments, and the comment reaches the agent at once.
  const anna = await reviewer('anna');
  await anna.goto(reviewPath);
  await anna
    .getByRole('article', { name: 'Document' })
    .getByText('thirty', { exact: false })
    .first()
    .evaluate((element) => {
      const node = [...element.childNodes].find((child) => child.textContent?.includes('thirty'))!;
      const start = node.textContent!.indexOf('thirty');
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + 'thirty'.length);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
    });
  await anna.getByLabel('New comment').fill('Why so often?');
  await anna.getByRole('button', { name: 'Comment', exact: true }).click();
  const created = await watch.next('comment.created');
  expect(created).toMatchObject({ quote: 'thirty', reviewer_text: 'Why so often?' });
  // The thread says the agent has the comment, and the author can't ask for an
  // update before the agent plans a change.
  await expect(anna.getByRole('region', { name: 'Comment by anna on "thirty"' })).toContainText(
    'The agent has the comment and is writing a reply.',
  );
  await expect(author.getByRole('button', { name: 'Update the docs' })).toBeDisabled();

  // The agent's reply shows on both pages without a reload.
  await agent.run(
    ['reply', '--seq', String(created.seq), '--planned-change', created.comment as string],
    'valid-change: I will make it sixty seconds. The change lands at the next update.\n',
  );
  const annaThread = anna.getByRole('region', { name: 'Comment by anna on "thirty"' });
  await expect(annaThread).toContainText('I will make it sixty seconds.');
  await expect(annaThread).not.toContainText('writing a reply');
  // The author's card stays collapsed, so its count shows the reply arrived.
  const authorThread = author.getByRole('region', { name: 'Comment by anna on "thirty"' });
  await authorThread.getByRole('button', { name: 'Show 1 reply' }).click();
  await expect(authorThread).toContainText('I will make it sixty seconds.');

  // Only the author sees Update the docs, and a click reaches the agent.
  await expect(anna.getByRole('button', { name: 'Update the docs' })).toHaveCount(0);
  await author.getByRole('button', { name: 'Update the docs' }).click();
  await expect(author.getByText('The agent will update the documents')).toBeVisible();
  await expect(author.getByRole('button', { name: 'Update the docs' })).toBeDisabled();
  await watch.next('publish.requested');

  agent.write('docs/plan.md', PLAN_2);
  agent.write('hints.json', JSON.stringify({ [created.comment as string]: { quote: 'sixty' } }));
  await agent.run([
    'publish',
    '--review',
    published.review.id,
    '--note',
    "Answers anna's comment on the interval.",
    '--anchors',
    'hints.json',
    'docs/plan.md',
  ]);
  await anna.goto(reviewPath);
  await expect(anna.getByRole('region', { name: 'Comment by anna on "sixty"' })).toContainText(
    'Moved',
  );

  // Anna reads what the update changed, and marks the new revision as reviewed.
  await anna.getByRole('switch', { name: 'Show changes' }).click();
  const page = anna.getByRole('article', { name: 'Document' });
  await expect(page.locator('ins')).toHaveText(['sixty']);
  await expect(page.locator('del')).toHaveText(['thirty']);
  await expect(anna.getByText('1 changed paragraph', { exact: true })).toBeVisible();
  await anna.getByRole('button', { name: 'Mark as reviewed' }).click();
  await expect(anna.getByText('Reviewed', { exact: true })).toBeVisible();
  await expect(
    anna
      .getByRole('navigation', { name: 'Documents in this review' })
      .getByRole('button', { name: /, reviewed/ }),
  ).toBeVisible();
  expect(await watch.next('revision.reviewed')).toMatchObject({
    revision: 2,
    by: { name: 'anna', kind: 'human' },
    openThreads: 1,
  });

  // Closing the review ends the watch, and the page turns read-only.
  await author.getByRole('button', { name: 'Show more actions' }).click();
  await author.getByRole('button', { name: 'Close review' }).click();
  await expect(author.getByText(/This review is closed/)).toBeVisible();
  const exit = await watch.exit;
  expect(exit.code, exit.stderr).toBe(0);
  expect(watch.events.at(-1)).toMatchObject({ type: 'review.closed' });
  expect(watch.events.map((event) => event.type)).toEqual([
    'comment.created',
    'publish.requested',
    'revision.reviewed',
    'review.closed',
  ]);
});
