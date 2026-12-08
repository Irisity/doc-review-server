import type { Locator, Page } from '@playwright/test';
import { expect, test, type Agent } from './harness';

// The comments rail is 320px wide. When it holds no thread and no comment
// form, it gives that width to the text, but only in a window narrow enough
// that keeping it would squeeze the text under 600px. In a wider window it
// keeps its space, so the text doesn't move when the first comment opens.
// A container query decides this, and jsdom evaluates no CSS, so only a
// browser can see it.

const PLAN = ['# Plan', '', 'The probe runs every thirty seconds.', ''].join('\n');

/** With the side panel open, this window leaves the page 590px, under the 952px cutoff. */
const NARROW = { width: 1000, height: 800 };
/** With the side panel open, this window leaves the page 1090px, over the 952px cutoff. */
const WIDE = { width: 1500, height: 800 };

async function open(agent: Agent, page: Page): Promise<void> {
  agent.write('docs/plan.md', PLAN);
  const published = JSON.parse(
    await agent.run(['publish', '--json', '--title', 'Plan', 'docs/plan.md']),
  ) as { review: { url: string } };
  await page.goto(new URL(published.review.url).pathname);
  await expect(page.getByRole('article', { name: 'Document' })).toContainText('thirty');
}

/** Select `word` the way a reader does with the mouse, and wait for the form to take the focus. */
async function select(page: Page, word: string): Promise<void> {
  await page
    .getByRole('article', { name: 'Document' })
    .getByText(word)
    .evaluate((element, target) => {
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
  await expect(page.getByLabel('New comment')).toBeFocused();
}

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  expect(found).not.toBeNull();
  return found!;
}

test('in a narrow window, an empty comments rail gives its width to the text until a selection opens the form', async ({
  agent,
  reviewer,
}) => {
  const page = await reviewer('anna');
  await page.setViewportSize(NARROW);
  await open(agent, page);
  const article = page.getByRole('article', { name: 'Document' });
  const rail = page.getByRole('complementary', { name: 'Comments' });

  await expect(rail).toBeHidden();
  const alone = await box(article);
  // Beside a 320px rail, the text would be 238px wide.
  expect(alone.width).toBeGreaterThan(560);

  await select(page, 'thirty');
  await expect(rail).toBeVisible();
  const form = await box(page.getByLabel('New comment'));
  const beside = await box(article);
  expect(beside.width).toBeLessThan(alone.width);
  expect(form.x).toBeGreaterThanOrEqual(beside.x + beside.width);
  await expect(article.getByText('thirty')).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Comment', exact: true })).toBeInViewport();
});

test('in a wide window, an empty comments rail keeps its width, so the text stays put when a selection opens the form', async ({
  agent,
  reviewer,
}) => {
  const page = await reviewer('anna');
  await page.setViewportSize(WIDE);
  await open(agent, page);
  const article = page.getByRole('article', { name: 'Document' });

  const before = await box(article);
  await select(page, 'thirty');
  await expect(page.getByRole('complementary', { name: 'Comments' })).toBeVisible();
  const after = await box(article);
  expect(after.x).toBe(before.x);
  expect(after.width).toBe(before.width);
});
