import type { Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from './harness';

// An HTML document renders in the review page from its own HTML. Only a
// browser draws its inline SVG and its Mermaid diagram, and only the real
// page shows that a comment on its text reaches the agent and follows the
// text into a new revision.

const ROWS_V1 = [
  '      <tr><td data-l="Item">Fuel</td><td data-l="Cost">&euro;1.20</td></tr>',
  '      <tr><td data-l="Item">Driver</td><td data-l="Cost">&euro;3.40</td></tr>',
];

/** The report, with `extraLines` after its heading and `rows` in its table. */
function report(rows: readonly string[], extraLines: readonly string[] = []): string {
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head><title>Parcel tracker</title><style>body{font-family:serif}.note mark[data-comment-ids]{background:rgb(0, 0, 255) !important}.added{background:rgb(255, 255, 255) !important}tr[data-diff-removed]{text-decoration:none !important}</style></head>',
    '<body>',
    '<header id="route">',
    '  <h1>How the parcel tracker works</h1>',
    ...extraLines,
    '  <p class="note">The tracker tells the customer when the van is <b>near</b> &amp; when it has arrived.</p>',
    '  <svg id="route-map" viewBox="0 0 400 120" role="img" aria-label="Route">',
    '    <defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" orient="auto">',
    '      <path d="M0,0 L10,5 L0,10 z"></path></marker></defs>',
    '    <line x1="10" y1="60" x2="300" y2="60" stroke="black" marker-end="url(#arrow)"></line>',
    '    <text x="350" y="65">Door</text>',
    '  </svg>',
    '</header>',
    '<section>',
    '  <pre class="mermaid">flowchart LR',
    '  Sorted --> Delivered</pre>',
    '  <table><tbody>',
    ...rows,
    '  </tbody></table>',
    '  <p>Back to the <a href="#route">route</a>.</p>',
    '</section>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

interface Listed {
  threads: { anchor: { status: string; quote: string; lines: number[] | null } }[];
}

/** Select one word of the document, as a reader does with the mouse, and post a comment on it. */
async function commentOnWord(page: Page, word: string, text: string): Promise<void> {
  await page
    .getByRole('article', { name: 'Document' })
    .getByText(word, { exact: false })
    .first()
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
  const field = page.getByLabel('New comment');
  await expect(field).toBeFocused();
  await field.fill(text);
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
}

test('an HTML document draws its SVG and diagram, and a comment on its text follows it into a new revision', async ({
  agent,
  reviewer,
}) => {
  agent.write('docs/report.html', report(ROWS_V1));
  const published = JSON.parse(
    await agent.run(['publish', '--json', '--title', 'Report', 'docs/report.html']),
  ) as { review: { url: string } };
  const page = await reviewer('anna');
  await page.goto(new URL(published.review.url).pathname);
  const article = page.getByRole('article', { name: 'Document' });
  await expect(article).toContainText('The tracker tells the customer');
  await expect(article).not.toContainText('Parcel tracker');
  await expect(article).not.toContainText('font-family');
  // The document sets no color or line height, and the elements in place of
  // html and body inherit nothing from the page.
  await expect(article.locator('p.note')).toHaveCSS('line-height', 'normal');
  await expect(article.locator('p.note')).toHaveCSS('color', 'rgb(0, 0, 0)');

  // The arrowhead still finds its marker after the sanitizer prefixed its id.
  const marker = await article.locator('line').evaluate((line) => {
    const reference = /url\(#(.+)\)/.exec(line.getAttribute('marker-end') ?? '')?.[1] ?? '';
    return document.getElementById(reference)?.tagName ?? null;
  });
  expect(marker).toBe('marker');
  await expect(article.locator('.mermaid-block svg')).toHaveCount(1);

  await commentOnWord(page, 'customer', 'Which customer, the sender or the receiver?');
  await expect(page.getByRole('region', { name: 'Comment by anna on "customer"' })).toBeVisible();

  // The document's own rule `.note mark[data-comment-ids] { background: blue !important }`
  // does not hide the highlight, because the page's important rules sit in a cascade layer,
  // which beats an important rule outside any layer. The rule has the specificity of the
  // page's rule for the active highlight, so only the layer keeps the page's rule ahead.
  const highlight = article.locator('mark[data-comment-ids]').first();
  await expect(highlight).toBeVisible();
  await expect(highlight).not.toHaveCSS('background-color', 'rgb(0, 0, 255)');

  // The agent removes a row and adds a line before the commented paragraph.
  // The comment follows its word to the next line.
  agent.write(
    'docs/report.html',
    report(ROWS_V1.slice(1), ['  <p class="added">Updated for the new depot.</p>']),
  );
  await agent.run(['publish', 'docs/report.html']);
  const listed = JSON.parse(await agent.run(['comments', '--json', 'docs/report.html'])) as Listed;
  expect(listed.threads).toHaveLength(1);
  expect(listed.threads[0].anchor).toMatchObject({
    status: 'placed',
    quote: 'customer',
    lines: [8, 8],
  });

  // The diff's marks keep their look against the document's own important
  // rules: the added line keeps its tint, and the removed row its strike-through.
  await page.reload();
  await page.getByRole('switch', { name: 'Show changes' }).click();
  const added = article.locator('[data-diff-added]', { hasText: 'Updated for the new depot.' });
  await expect(added).toBeVisible();
  await expect(added).not.toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(article.locator('tr[data-diff-removed]')).toHaveCSS(
    'text-decoration-line',
    'line-through',
  );
});

// A document whose CSS reaches for the page: it restyles every element,
// hides the page's bars and buttons, and pins a stamp to the window's corner.
const OVERVIEW = [
  '<!doctype html>',
  '<html lang="en">',
  '<head><style>',
  ':root { color-scheme: light dark; --ink: light-dark(rgb(10, 10, 10), rgb(240, 240, 240));',
  // The page names this property too. The document's value must not reach the page's marks.
  '  --mark-bg: rgb(0, 255, 0); --mark-bg-active: rgb(0, 255, 0); }',
  '* { font-family: monospace !important; }',
  'header, nav, aside, button { display: none; background: rgb(255, 0, 0) !important; }',
  'body { color: var(--ink); }',
  '.stamp { position: fixed; top: 0; left: 0; z-index: 9999; }',
  'td::before { content: attr(data-l) ": "; }',
  '</style></head>',
  '<body>',
  '  <p class="lead">Audit overview</p>',
  '  <section class="slide"><h2>One</h2></section>',
  '  <section class="slide"><h2>Two</h2></section>',
  '  <div class="stamp">Draft</div>',
  '  <table><tbody><tr><td data-l="Owner">Platform</td></tr></tbody></table>',
  // Elements without any CSS from the document, whose presentation attributes
  // and class names must still act as the browser's defaults say.
  '  <svg id="s" width="40" height="20"><rect width="40" height="20" fill="rgb(255, 0, 0)"/></svg>',
  '  <table cellpadding="7"><tr><td id="t">x</td></tr></table>',
  '  <div class="hidden" id="h">shown</div>',
  '  <div class="container" id="c">x</div>',
  '</body>',
  '</html>',
  '',
].join('\n');

test("an HTML document's CSS styles only the document, follows the page's theme, and keeps a fixed element inside it", async ({
  agent,
  reviewer,
}) => {
  agent.write('docs/plan.md', '# Plan\n\nThe probe runs every thirty seconds.\n');
  agent.write('docs/overview.html', OVERVIEW);
  const published = JSON.parse(
    await agent.run([
      'publish',
      '--json',
      '--title',
      'Audit',
      'docs/plan.md',
      'docs/overview.html',
    ]),
  ) as { review: { url: string } };
  const page = await reviewer('anna');
  await page.addInitScript(() =>
    window.localStorage.setItem('doc-review.display', JSON.stringify({ theme: 'dark' })),
  );
  await page.goto(new URL(published.review.url).pathname);
  const article = page.getByRole('article', { name: 'Document' });
  await expect(article).toContainText('thirty seconds');
  // A markdown document keeps the 760px column.
  const column = article.locator('xpath=ancestor::div[contains(@class, "min-w-0")][1]');
  await expect(column).toHaveCSS('max-width', '760px');

  const banner = page.getByRole('banner');
  const display = page.getByRole('button', { name: 'Display' });
  const look = async () => ({
    banner: await banner.evaluate((element) => {
      const style = getComputedStyle(element);
      return [style.display, style.backgroundColor, style.fontFamily];
    }),
    display: await display.evaluate((element) => {
      const style = getComputedStyle(element);
      return [style.display, style.backgroundColor, style.fontFamily];
    }),
  });
  const before = await look();

  await page
    .getByRole('navigation', { name: 'Documents in this review' })
    .getByRole('button', { name: /overview\.html/ })
    .click();
  await expect(article).toContainText('Audit overview');
  expect(await look()).toEqual(before);
  // An HTML document takes the card's full width.
  await expect(column).toHaveCSS('max-width', 'none');

  // The fixed stamp stays inside the document element.
  const outer = (await article.boundingBox())!;
  const stamp = (await article.getByText('Draft').boundingBox())!;
  expect(stamp.x).toBeGreaterThanOrEqual(outer.x);
  expect(stamp.y).toBeGreaterThanOrEqual(outer.y);

  // The page's dark theme picks the dark side of the document's colors.
  await expect(article.locator('.doc-html-root')).toHaveAttribute('data-theme', 'dark');
  await expect(article.getByText('Audit overview')).toHaveCSS('color', 'rgb(240, 240, 240)');
  // The table's labels come from the document's own data attributes.
  const label = await article
    .locator('td')
    .first()
    .evaluate((cell) => getComputedStyle(cell, '::before').content);
  expect(label).toBe('"Owner: "');

  // Each slide shows its number from a counter that the document's body resets.
  const numbered = await article
    .locator('section.slide')
    .nth(1)
    .evaluate((slide) => ({
      content: getComputedStyle(slide, '::before').content,
      increment: getComputedStyle(slide).counterIncrement,
      reset: getComputedStyle(slide.closest('.doc-html-body')!).counterReset,
    }));
  expect(numbered).toEqual({
    content: 'counter(doc-slide)',
    increment: 'doc-slide 1',
    reset: 'doc-slide 0',
  });

  // The page's own styles do not reach the document. An SVG keeps its fill
  // and size, and a table its cellpadding, as the browser's defaults say.
  await expect(article.locator('#user-content-s rect')).toHaveCSS('fill', 'rgb(255, 0, 0)');
  expect((await article.locator('#user-content-s').boundingBox())!.width).toBe(40);
  await expect(article.locator('#user-content-t')).toHaveCSS('padding-top', '7px');
  // The page's utility classes do not match the document's class names.
  await expect(article.locator('#user-content-h')).toBeVisible();
  await expect(article.locator('#user-content-c')).toHaveCSS('max-width', 'none');

  // The document's custom properties have names of their own. A document that
  // sets --mark-bg, which the page's highlight rules read, leaves the page's
  // value in place.
  await commentOnWord(page, 'overview', 'Which audit?');
  const highlight = article.locator('mark[data-comment-ids]').first();
  await expect(highlight).toBeVisible();
  const pageBackground = await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.background = 'var(--mark-bg)';
    document.body.append(probe);
    const color = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return color;
  });
  expect(pageBackground).not.toBe('rgb(0, 255, 0)');
  const marked = await highlight.evaluate((element) => getComputedStyle(element).backgroundColor);
  expect([pageBackground, marked].includes('rgb(0, 255, 0)')).toBe(false);
  expect(marked).not.toBe('rgb(0, 255, 0)');
});

// A 2 by 1 PNG, and an SVG image of 30 by 20 pixels.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAADklEQVR4nGP4z8DwHwQBEPgD/U6VwW8AAAAASUVORK5CYII=',
  'base64',
);
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="20"><rect width="30" height="20"/></svg>\n';

test('the page loads the local images that markdown and HTML documents name from the server', async ({
  agent,
  reviewer,
}) => {
  mkdirSync(join(agent.checkout, 'docs', 'img'), { recursive: true });
  writeFileSync(join(agent.checkout, 'docs', 'img', 'chart.png'), PNG);
  writeFileSync(join(agent.checkout, 'docs', 'img', 'flow.svg'), SVG);
  agent.write('docs/plan.md', '# Plan\n\n![The chart](img/chart.png)\n');
  agent.write(
    'docs/report.html',
    '<!doctype html><html><body><p><img src="img/flow.svg" alt="The flow"></p></body></html>\n',
  );
  const published = JSON.parse(
    await agent.run(['publish', '--json', 'docs/plan.md', 'docs/report.html']),
  ) as { review: { url: string }; files: { documentId: string }[] };
  const page = await reviewer('anna');
  const path = new URL(published.review.url).pathname;

  await page.goto(path);
  const chart = page.getByRole('img', { name: 'The chart' });
  await expect(chart).toHaveAttribute('src', /^\/api\/v1\/reviews\/r_\w+\/images\/[0-9a-f]{64}$/);
  await expect.poll(() => chart.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(2);

  await page.goto(`${path}?document=${published.files[1].documentId}`);
  const flow = page.getByRole('img', { name: 'The flow' });
  await expect.poll(() => flow.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(30);
});
