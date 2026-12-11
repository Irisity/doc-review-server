import type { Page } from '@playwright/test';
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
    '<head><title>Parcel tracker</title><style>body{font-family:serif}</style></head>',
    '<body>',
    '<header id="route">',
    '  <h1>How the parcel tracker works</h1>',
    ...extraLines,
    '  <p>The tracker tells the customer when the van is <b>near</b> &amp; when it has arrived.</p>',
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

  // The arrowhead still finds its marker after the sanitizer prefixed its id.
  const marker = await article.locator('line').evaluate((line) => {
    const reference = /url\(#(.+)\)/.exec(line.getAttribute('marker-end') ?? '')?.[1] ?? '';
    return document.getElementById(reference)?.tagName ?? null;
  });
  expect(marker).toBe('marker');
  await expect(article.locator('.mermaid-block svg')).toHaveCount(1);

  await commentOnWord(page, 'customer', 'Which customer, the sender or the receiver?');
  await expect(page.getByRole('region', { name: 'Comment by anna on "customer"' })).toBeVisible();

  // The agent removes a row and adds a line before the commented paragraph.
  // The comment follows its word to the next line.
  agent.write(
    'docs/report.html',
    report(ROWS_V1.slice(1), ['  <p>Updated for the new depot.</p>']),
  );
  await agent.run(['publish', 'docs/report.html']);
  const listed = JSON.parse(await agent.run(['comments', '--json', 'docs/report.html'])) as Listed;
  expect(listed.threads).toHaveLength(1);
  expect(listed.threads[0].anchor).toMatchObject({
    status: 'placed',
    quote: 'customer',
    lines: [8, 8],
  });
});
