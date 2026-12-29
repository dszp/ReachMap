import type { Page } from '@playwright/test';
import { check } from './check.ts';
import { isOnePerRow } from './one-per-row.ts';
import { expect, settle, test } from './test.ts';

const lookFor = async (page: Page, text: string) => {
  await page.goto('/lookup');
  await page.getByRole('searchbox').fill(text);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByRole('status', { name: 'Result' })).toContainText('match');
  await settle(page);
};
for (const [name, text, connections] of [['most', 'busy', 58], ['unknown', 'level unknown', 1], ['systems', 'parentco', 6]] as const) {
  test(`a breach of ${text}: every connection is in the flowchart, one item per row`, async ({ page, isMobile }, { project }) => {
    await lookFor(page, text);
    const chart = page.getByRole('list', { name: /^Flowchart of/ });
    const ids = await chart.locator('a[href*="connection="]').evaluateAll((links) => links.map((a) => new URL((a as HTMLAnchorElement).href).searchParams.get('connection')));
    expect(new Set(ids).size, 'connections drawn').toBe(connections);
    await expect(page.getByRole('article')).toHaveCount(connections);
    await isOnePerRow(page);
    const sizes = await page.evaluate(() => [...document.querySelectorAll('[data-one-per-row] *')].filter((e) => [...e.childNodes].some((node) => node.nodeType === 3 && node.textContent!.trim())).map((e) => parseFloat(getComputedStyle(e).fontSize)));
    expect(Math.min(...sizes), 'the smallest text').toBeGreaterThanOrEqual(12);
    await check(page, `breach-${name}`, isMobile, project.name);
  });
}

test('with many connections, a card has its steps and access, and the rest opens', async ({ page }) => {
  await lookFor(page, 'busy');
  const card = page.getByRole('article').filter({ has: page.getByRole('checkbox') }).nth(3);
  await expect(card.getByText('How to turn it off')).toBeVisible();
  await expect(card.getByText('Who can act', { exact: true })).toBeHidden();
  await card.getByText(/^Who can act, next places and more/).click();
  for (const label of ['Who can act', 'Next', 'Status']) await expect(card.getByText(label, { exact: true }).first(), label).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('article').nth(5).getByText('Who can act', { exact: true }), 'on paper').toBeVisible();
});

test('the next places and the stop reasons are there, and a mark counts', async ({ page }) => {
  await lookFor(page, 'level unknown');
  await expect(page.getByRole('list', { name: 'Possible next places' }).getByRole('listitem')).toHaveCount(2);
  await expect(page.getByText('Possible, not proven').first()).toBeVisible();
  await page.getByRole('checkbox', { name: /^I turned it off/ }).check();
  await expect(page.getByRole('status', { name: /^Progress/ })).toHaveText('1 of 1 marked as turned off');
  await page.reload();
  await expect(page.getByRole('searchbox')).toHaveValue('');
});

test('the legend opens over the page, and Back closes it', async ({ page, isMobile }, { project }) => {
  await lookFor(page, 'parentco');
  await page.getByRole('button', { name: 'Legend' }).click();
  await expect(page.getByRole('dialog', { name: 'Legend' })).toBeVisible();
  await check(page, 'breach-legend', isMobile, project.name);
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Flowchart of ParentCo' })).toBeVisible();
});

test('it prints with its flowchart, and boxes to tick', async ({ page }, { project }) => {
  await lookFor(page, 'parentco');
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('list', { name: 'Flowchart of ParentCo' })).toBeVisible();
  await expect(page.getByRole('checkbox')).toHaveCount(5);
  await expect(page.getByRole('button')).toHaveCount(0);
  if (project.name === 'desktop-light') await page.pdf({ path: 'test-results/screenshots/breach-print.pdf', format: 'Letter' });
});
