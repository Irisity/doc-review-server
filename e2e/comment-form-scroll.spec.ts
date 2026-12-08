import type { Page } from '@playwright/test';
import { expect, test } from './harness';

// Selecting text opens the new-comment form beside the selection. The page
// must stay where the reader left it, and scroll only as far as it takes to
// show the whole form. The form used to take the focus before it moved beside
// the selection, and the browser scrolled the page to where the form first
// sat. jsdom lays nothing out, so only a browser can see that scroll.

const LONG = [
  '# Long',
  '',
  ...Array.from({ length: 60 }, (_, i) => [`Paragraph ${i} talks about item${i} here.`, '']).flat(),
].join('\n');

const VIEWPORT = { width: 1400, height: 800 };

function paragraph(page: Page, word: string) {
  return page.getByRole('article', { name: 'Document' }).getByText(`about ${word} here`);
}

/** Scroll the page so that the top of `word`'s paragraph sits `top` pixels below the window's top. */
async function placeAt(page: Page, word: string, top: number): Promise<void> {
  await paragraph(page, word).evaluate((element, wanted) => {
    window.scrollBy(0, element.getBoundingClientRect().top - wanted);
  }, top);
}

/** Select `word` the way a reader does with the mouse, and wait for the form to take the focus. */
async function select(page: Page, word: string): Promise<void> {
  await paragraph(page, word).evaluate((element, target) => {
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

const scrollY = (page: Page) => page.evaluate(() => window.scrollY);

test('selecting text keeps the page in place and shows the whole comment form', async ({
  agent,
  reviewer,
}) => {
  agent.write('docs/long.md', LONG);
  const published = JSON.parse(
    await agent.run(['publish', '--json', '--title', 'Long', 'docs/long.md']),
  ) as { review: { url: string } };
  const page = await reviewer('anna');
  await page.setViewportSize(VIEWPORT);
  await page.goto(new URL(published.review.url).pathname);
  await expect(paragraph(page, 'item40')).toBeAttached();

  // A selection near the bottom of the window, far down the document. The
  // form below it doesn't fit, so the page scrolls just enough to show it.
  await placeAt(page, 'item40', VIEWPORT.height - 150);
  const before = await scrollY(page);
  await select(page, 'item40');
  await expect(page.getByRole('button', { name: 'Comment', exact: true })).toBeInViewport({
    ratio: 1,
  });
  await expect(paragraph(page, 'item40')).toBeInViewport();
  const scrolled = (await scrollY(page)) - before;
  expect(scrolled).toBeGreaterThanOrEqual(0);
  expect(scrolled).toBeLessThan(300);

  // A second selection while the first form is open and out of view. The new
  // form fits beside it, so the page doesn't move.
  await placeAt(page, 'item12', 200);
  const beforeSecond = await scrollY(page);
  await select(page, 'item12');
  await expect(page.getByRole('button', { name: 'Comment', exact: true })).toBeInViewport({
    ratio: 1,
  });
  expect(await scrollY(page)).toBe(beforeSecond);
});
