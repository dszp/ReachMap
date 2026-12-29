import type { Page } from '@playwright/test';
import { check, fitsWidth } from './check.ts';
import { isOnePerRow } from './one-per-row.ts';
import { expect, settle, test } from './test.ts';

const openClients = async (page: Page, row = '') => { await page.goto(`/clients${row && `?row=${row}`}`); await settle(page); };
const group = (page: Page, name: string) => page.locator(`[data-group="${name}"]`);

test('the groups stand under each other, and add up', async ({ page, isMobile }, { project }) => {
  await openClients(page);
  await isOnePerRow(page);
  const tops = await page.locator('[data-group]').evaluateAll((all) => all.map((one) => { const { left, top, bottom } = one.getBoundingClientRect(); return { left, top, bottom }; }));
  expect(tops).toHaveLength(5);
  for (const [i, { left, top }] of tops.entries()) if (i) expect([left, top > tops[i - 1]!.bottom]).toEqual([tops[0]!.left, true]);
  const totals = (await page.locator('dl[aria-label="All groups"] dd:not(.contents)').allTextContents()).map(Number);
  expect(totals.slice(0, -1).reduce((a, b) => a + b)).toBe(totals.at(-1));
  await check(page, 'clients', isMobile, project.name);
  if (isMobile) {
    await page.setViewportSize({ width: 360, height: 740 });
    await fitsWidth(page);
    // The links to the pages take two lines, as before this page.
    expect(new Set(await page.getByRole('navigation', { name: 'Pages' }).getByRole('link').evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().top)))).size).toBe(2);
  }
});

test('a row lists its vendors, stands in the address, and closes with Back', async ({ page, isMobile }, { project }) => {
  await openClients(page);
  const row = group(page, 'both').getByRole('button', { name: /^Not confirmed/ });
  await row.focus();
  await page.keyboard.press('Enter');
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  await expect(row).toBeFocused();
  await expect(page).toHaveURL(/row=both\.open$/);
  const list = page.getByRole('list', { name: 'Internal and sold to clients: not confirmed' });
  await expect(list.locator('> li')).toHaveCount(10);
  await isOnePerRow(page);
  await check(page, 'clients-open', isMobile, project.name);
  const more = page.getByRole('button', { name: /^Show \d+ more vendors?$/ });
  const rest = Number((await more.textContent())!.match(/\d+/)![0]);
  await more.click();
  await expect(list.locator('> li')).toHaveCount(10 + rest);
  await page.goBack();
  await expect(row).toHaveAttribute('aria-expanded', 'false');
});

test('a vendor that is not confirmed leads to its questions', async ({ page }) => {
  await openClients(page, 'both.open');
  const link = page.getByRole('link', { name: /^Questions about / }).first();
  const name = (await link.textContent())!.replace('Questions about ', '');
  await link.click();
  await expect(page).toHaveURL(/\/fill-in$/);
  await expect(page.getByLabel('Vendor').locator('option:checked')).toHaveText(name);
});

test('a filter says what it cannot tell, and the rule opens on the page', async ({ page, isMobile }, { project }) => {
  await openClients(page);
  await page.getByLabel('Kind of data').selectOption({ label: 'Passwords' });
  await expect(page.getByText('The same data can also be recorded under another name.', { exact: false })).toBeVisible();
  await expect(group(page, 'internal').getByText('Keeps only other data')).toBeVisible();
  await page.getByText('What the rows mean').click();
  await expect(page.getByText('That does not mean no.', { exact: false })).toBeVisible();
  await check(page, 'clients-filter', isMobile, project.name);
});

test('one that is not in use but still has clients’ data is in sight', async ({ page }) => {
  await openClients(page);
  await expect(page.getByText(/marked as not in use still keeps? or can reach clients’ data/)).toBeVisible();
  await expect(page.getByRole('list', { name: 'Not in use, with clients’ data' }).getByRole('listitem').first()).toBeVisible();
});

test('it prints the counts and the open list, without controls', async ({ page }) => {
  await openClients(page, 'both.open');
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByLabel('Kind of data')).toBeHidden();
  await expect(page.getByText('What the rows mean')).toBeHidden();
  await expect(page.getByRole('button', { name: /^Show \d+ more/ })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Internal and sold to clients: not confirmed' }).getByRole('listitem').nth(10)).toBeVisible();
});
