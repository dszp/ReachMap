import { expect, test } from '../e2e/test.ts';
import { readDemo } from '../tools/demo.ts';
import { DEMO_PAGES } from './pages.ts';

/** The rest of a longer page is left out of its picture. */
const TALLEST = 1600;
const NOW = '2026-01-20T15:00:00.000Z';

for (const { name, path, shows, search, isWhole, from } of DEMO_PAGES) {
  test(`${name} has demo data to show`, async ({ page }, { project }) => {
    await page.clock.setFixedTime(NOW);
    // The server says when it made a flowchart, and each picture would have another time.
    await page.route('**/api/export/flowchart', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...await response.json() as object, at: NOW } });
    });
    await page.goto(path);
    await expect(page.getByText(/^Data collected 15 Jan 2026$/)).toBeVisible();
    if (search) {
      await page.getByRole('searchbox').fill(search);
      await page.getByRole('searchbox').press('Enter');
      await expect(page.getByRole('status', { name: 'Result' })).toContainText('match');
    }
    await expect(page.getByText(/^Loading/)).toHaveCount(0);
    if (isWhole) {
      const zoomOut = page.getByRole('button', { name: 'Zoom out' });
      while (await zoomOut.isEnabled()) await zoomOut.click();
      await page.mouse.move(0, 0);
    }
    await expect(page.getByText(readDemo().notice).first()).toBeVisible();
    for (const text of shows) await expect(page.locator('main'), text).toContainText(text, { ignoreCase: true });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map((image) => image.decode().catch(() => {})));
    });
    const { width } = page.viewportSize()!;
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    const y = from ? Math.floor(await page.getByRole('heading', { name: from, exact: true }).evaluate((heading) => heading.getBoundingClientRect().top + window.scrollY)) - 16 : 0;
    const picture = { animations: 'disabled', caret: 'hide', fullPage: true, clip: { x: 0, y, width, height: Math.min(height - y, TALLEST) } } as const;
    await page.screenshot({ ...picture, ...(process.env.SCREENSHOTS && { path: `docs/screenshots/${name}-${project.name}.png` }) });
  });
}
