import type { Page } from '@playwright/test';
import { expect, test } from './harness';

// The reader steps through a diff's changes with the arrow buttons in the
// document's header. The header sticks below the top bar, and the buttons
// must not move when a step scrolls the page from its top. Otherwise the
// reader's next click misses the button. jsdom lays nothing out, so only a
// browser can see the header move.

const paragraphs = (changed: (i: number) => boolean) =>
  [
    '# Long',
    '',
    ...Array.from({ length: 60 }, (_, i) => [
      `Paragraph ${i} talks about ${changed(i) ? 'something new' : `item${i}`} here.`,
      '',
    ]).flat(),
  ].join('\n');

const VIEWPORT = { width: 1400, height: 800 };

const box = async (page: Page, name: string) =>
  (await page.getByRole('button', { name, exact: true }).boundingBox())!;

/** Wait until the page has scrolled and has stopped scrolling. */
async function settled(page: Page): Promise<void> {
  let last = -1;
  await expect
    .poll(async () => {
      const now = await page.evaluate(() => window.scrollY);
      const still = now > 0 && now === last;
      last = now;
      return still;
    })
    .toBe(true);
}

test('the change buttons stay put when the first step scrolls the page', async ({
  agent,
  reviewer,
}) => {
  agent.write(
    'docs/long.md',
    paragraphs(() => false),
  );
  const published = JSON.parse(
    await agent.run(['publish', '--json', '--new', '--title', 'Long', 'docs/long.md']),
  ) as { review: { id: string; url: string } };
  agent.write(
    'docs/long.md',
    paragraphs((i) => i % 15 === 10),
  );
  await agent.run(['publish', '--json', '--review', published.review.id, 'docs/long.md']);

  const page = await reviewer('anna');
  await page.setViewportSize(VIEWPORT);
  await page.goto(`${new URL(published.review.url).pathname}?revision=2&compare=1`);
  await expect(page.getByRole('button', { name: 'Next change' })).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  const before = await box(page, 'Next change');
  await page.getByRole('button', { name: 'Next change' }).click();
  await settled(page);
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  const after = await box(page, 'Next change');
  expect(after.y).toBe(before.y);
});
