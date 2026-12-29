import type { Page } from '@playwright/test';
import { check } from './check.ts';
import { isOnePerRow } from './one-per-row.ts';
import { expect, settle, test } from './test.ts';

const openTop = async (page: Page) => { await page.goto('/top'); await settle(page); };
const list = (page: Page, size = 10) => page.getByRole('list', { name: `Top ${size} vendors` });
const row = (page: Page, id: string) => page.locator(`li[data-vendor="${id}"]`);
const select = (page: Page, id: string) => row(page, id).getByRole('button').first().click();
/** The number of each thick line that ends at a row is level with that row. */
const linesMeetRows = (page: Page) => page.evaluate(() => {
  const svg = document.querySelector('[data-sign^="side/"]')!.closest('svg')!.getBoundingClientRect();
  const centers = [...document.querySelectorAll('[data-number-of]')].map((element) => { const box = element.getBoundingClientRect(); return box.top + box.height / 2 - svg.top; });
  return [...document.querySelectorAll<SVGPathElement>('[data-sign="side/line"] path')].every((path) => [path.getPointAtLength(0), path.getPointAtLength(path.getTotalLength())].every(({ y }) => centers.some((center) => Math.abs(center - y) < 1.5)));
});

test('the top 10 and 25: one item per row, joined by lines', async ({ page, isMobile }, { project }) => {
  await openTop(page);
  await expect(list(page).locator('> li')).toHaveCount(10);
  await isOnePerRow(page);
  await expect.poll(() => linesMeetRows(page)).toBe(true);
  await check(page, 'top-10', isMobile, project.name);
  await page.getByRole('button', { name: 'Top 25' }).click();
  await expect(list(page, 25).locator('> li')).toHaveCount(25);
  await isOnePerRow(page);
  await expect.poll(() => linesMeetRows(page)).toBe(true);
  await check(page, 'top-25', isMobile, project.name);
});

test('a selected vendor says why it is there, and marks what it is connected to', async ({ page, isMobile }, { project }) => {
  await openTop(page);
  await select(page, 'cedar-service');
  const chosen = row(page, 'cedar-service');
  await expect(chosen.getByRole('heading', { name: /^Why it is here: \d+ of 12$/ })).toBeVisible();
  await expect(chosen.getByText('Hazel Remote can do almost anything in Requests. This is the highest of 2 connections.')).toBeVisible();
  await expect(row(page, 'hazel-remote').getByText('Hazel Remote can do almost anything in Requests.', { exact: false })).toBeVisible();
  await isOnePerRow(page);
  const sizes = await page.evaluate(() => [...document.querySelectorAll('main *')].filter((e) => [...e.childNodes].some((node) => node.nodeType === 3 && node.textContent!.trim())).map((e) => parseFloat(getComputedStyle(e).fontSize)));
  expect(Math.min(...sizes), 'the smallest text').toBeGreaterThanOrEqual(12);
  await check(page, 'top-selected', isMobile, project.name);
});

test('the rule and the legend open on the page', async ({ page, isMobile }, { project }) => {
  await openTop(page);
  await page.getByText('How the points work').click();
  await expect(page.getByText('10 or more')).toBeVisible();
  await page.getByText('Legend', { exact: true }).click();
  await expect(page.getByText('Filled dot')).toBeVisible();
  await check(page, 'top-legend', isMobile, project.name);
});

test('someone keeps a vendor out, and takes it back', async ({ page }, { project }) => {
  // It changes the record, so each project that runs it needs one of its own.
  const id = ({ 'phone-light': 'elm-billing', 'desktop-light': 'willow-documents' } as Record<string, string>)[project.name];
  test.skip(!id);
  await openTop(page);
  await page.getByRole('button', { name: 'Top 25' }).click();
  await select(page, id!);
  await row(page, id!).getByRole('radio', { name: 'Keep out of the list' }).check();
  await row(page, id!).getByRole('button', { name: /^Save/ }).click();
  await expect(row(page, id!).getByText('Say why.')).toBeVisible();
  await row(page, id!).getByLabel('Why', { exact: true }).fill('We replace it in March.');
  await row(page, id!).getByRole('button', { name: /^Save/ }).click();
  const kept = page.getByRole('list', { name: 'Kept out by you' });
  await expect(kept.locator(`li[data-vendor="${id}"]`).getByText('“We replace it in March.”')).toBeVisible();
  await expect(kept.locator(`li[data-vendor="${id}"]`).getByText(/^\S+@\S+, \d+ \w+ \d{4}\. By points it is number/)).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText(/^Undone\. The points decide about/)).toBeVisible();
  await expect(list(page, 25).locator(`li[data-vendor="${id}"]`)).toBeVisible();
});

test('it prints as a list, without buttons or lines', async ({ page }, { project }) => {
  await openTop(page);
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('button', { name: 'Top 25' })).toBeHidden();
  await expect(page.locator('[data-sign^="side/"]').first()).toBeHidden();
  await expect(page.getByText('How the points work'), 'a closed part').toBeHidden();
  await expect(list(page).locator('> li').nth(9)).toBeVisible();
  if (project.name === 'desktop-light') await page.pdf({ path: 'test-results/screenshots/top-print.pdf', format: 'Letter' });
});
