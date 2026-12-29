import type { Page } from '@playwright/test';
import type { LookupAnswer } from '../src/shared/api.ts';
import { check } from './check.ts';
import { expect, settle, test } from './test.ts';

// Where to check on a vendor, and whom to call.

const block = (page: Page) => page.getByRole('region', { name: 'Where to check' }).or(page.getByRole('group', { name: 'Where to check' }));
const lookFor = async (page: Page, text: string) => {
  await page.goto('/lookup');
  await page.getByRole('searchbox').fill(text);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByRole('status', { name: 'Result' })).toContainText('match');
  await settle(page);
};

test('they look right on a vendor with many long addresses, with none, and with few', async ({ page, isMobile }, { project }) => {
  for (const [id, links] of [['long', 7], ['level-read', 0], ['parentco', 2], ['gone', 1]] as const) {
    await page.goto(`/vendors/${id}`);
    await settle(page);
    await expect(block(page).getByRole('link'), id).toHaveCount(links);
    if (id !== 'long') expect((await block(page).boundingBox())!.height, `${id} is compact`).toBeLessThanOrEqual(260);
    await check(page, `contacts-${id}`, isMobile, project.name);
  }
});
test('they look right in the lookup', async ({ page, isMobile }, { project }) => {
  for (const [text, vendor] of [['avery', false], ['level read', false], ['desk', true]] as const) {
    await lookFor(page, text);
    await expect(block(page), text).toHaveCount(1);
    await expect(block(page).getByText('Vendor', { exact: true }), text).toHaveCount(vendor ? 1 : 0);
    await check(page, `contacts-lookup-${text.replace(' ', '-')}`, isMobile, project.name);
  }
});
test('the printed lookup shows the full addresses', async ({ page }, { project }) => {
  await lookFor(page, 'avery');
  const links = block(page).getByRole('link');
  await expect(links).toHaveCount(7);
  await page.emulateMedia({ media: 'print' });
  await expect(block(page).getByText('555-0100, extension 12, Monday to Friday')).toBeVisible();
  for (const [i, link] of (await links.all()).entries()) {
    await expect(link, `link ${i + 1}`).toBeVisible();
    // The text itself, because paper has no address behind it. Nothing may cut it off.
    const { text, href, isCut } = await link.evaluate((a: HTMLAnchorElement) => {
      const [own, box] = [a.getBoundingClientRect(), a.closest('.card')!.getBoundingClientRect()];
      return { text: a.innerText, href: a.getAttribute('href'), isCut: own.right > box.right + 1 || own.bottom > box.bottom + 1 || a.scrollWidth > a.clientWidth + 1 && getComputedStyle(a).overflow !== 'visible' };
    });
    expect({ text, isCut }, `link ${i + 1}`).toEqual({ text: href, isCut: false });
  }
  await page.screenshot({ path: `test-results/screenshots/contacts-print-${project.name}.png`, fullPage: true });
});
test('a status page opens in a new tab that cannot reach this one', async ({ page, context, allowed }, { project }) => {
  allowed.problems.push(/^request: https:\/\/status\.example\.com\//);
  test.skip(project.name !== 'desktop-light', 'the same everywhere');
  await context.route('https://status.example.com/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>Status</title>' }));
  await page.goto('/vendors/parentco');
  await settle(page);
  const opened = context.waitForEvent('page');
  await block(page).getByRole('link', { name: 'https://status.example.com/' }).click();
  const tab = await opened;
  await tab.waitForLoadState();
  expect(await tab.evaluate(() => [window.opener, document.referrer])).toEqual([null, '']);
  await tab.close();
  expect(page.url(), 'this page stays').toContain('/vendors/parentco');
});
test('the form takes several addresses, and names the wrong one', async ({ page, isMobile }, { project }) => {
  await page.goto('/vendors/long');
  await settle(page);
  await page.getByRole('button', { name: /^Edit Avery/ }).first().click();
  await page.getByLabel('Status pages, entry 3').fill('http://status.example.com/');
  await page.getByLabel(/^Reason for this change/).fill('Checked');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Entry 3: Enter a full address that starts with https://.')).toBeVisible();
  await expect(page.getByLabel('Status pages, entry 3'), 'the focus is on the wrong entry').toBeFocused();
  await check(page, 'contacts-form', isMobile, project.name);
});
/** Changes what the search found: the demo data has no vendor with this many connections. */
const change = (page: Page, how: (answer: LookupAnswer, other: LookupAnswer) => void) => page.route('**/api/lookup', async (route) => {
  const other = await (await route.fetch({ postData: JSON.stringify({ q: 'avery' }) })).json() as LookupAnswer;
  const response = await route.fetch();
  const answer = await response.json() as LookupAnswer;
  how(answer, other);
  await route.fulfill({ response, json: answer });
});
const isInView = (page: Page) => page.evaluate(() => { const { top, bottom } = document.activeElement!.getBoundingClientRect(); return top >= 0 && bottom <= innerHeight; });
test('a button goes past many connections to where to check', async ({ page, isMobile }, { project }) => {
  await change(page, ({ hits }, { hits: [avery] }) => { hits[0]!.vendor = avery!.vendor; });
  await lookFor(page, 'busy hub');
  const jump = page.getByRole('button', { name: /^Where to check/ });
  expect((await jump.boundingBox())!.y, 'on the first screen').toBeLessThan(page.viewportSize()!.height);
  await check(page, 'contacts-jump', isMobile, project.name);
  await jump.click();
  await expect(block(page).getByRole('heading', { name: 'Where to check' })).toBeFocused();
  expect(await isInView(page), 'the heading is in view').toBe(true);
  await page.screenshot({ path: `test-results/screenshots/contacts-jumped-${project.name}.png` });
  await page.emulateMedia({ media: 'print' });
  await expect(jump).toBeHidden();
});
test('several matches with one vendor look right, archived ones too', async ({ page, isMobile }, { project }) => {
  await change(page, (answer, { hits: [avery] }) => {
    const [hit] = answer.hits;
    const more = (id: string, title: string) => ({ ...hit!, title, end: { ...hit!.end, id } });
    answer.hits = [hit!, more('files', 'Files')];
    answer.archived = [{ ...more('phones', 'Phones'), vendor: avery!.vendor }, { ...more('backup', 'Backup'), vendor: hit!.vendor }];
  });
  await lookFor(page, 'desk');
  await expect(block(page)).toHaveCount(2);
  await check(page, 'contacts-same-vendor', isMobile, project.name);
  await page.getByRole('region', { name: 'Files' }).getByRole('button', { name: /^Where to check/ }).first().click();
  await expect(block(page).first().getByRole('heading', { name: 'Where to check' })).toBeFocused();
});
test('a conflict shows each address on its own line', async ({ page, isMobile, allowed }, { project }) => {
  allowed.problems.push(/^console: Failed to load resource/);
  await page.goto('/vendors/long');
  await settle(page);
  await page.getByRole('button', { name: /^Edit Avery/ }).first().click();
  const theirs = ['https://status.example.com/', 'https://status.example.net/'];
  await page.route('**/api/changes', (route) => route.fulfill({ status: 409, json: { ok: false, error: 'conflict', version: 2, changed: [{ field: 'statusPages', theirs }] } }));
  await page.route('**/api/record/vendor/long', async (route) => {
    const { record } = await (await route.fetch()).json() as { record: object };
    await route.fulfill({ json: { record: { ...record, statusPages: theirs, version: 2 }, observations: [] } });
  });
  await page.route('**/api/history/vendor/long', (route) => route.fulfill({
    json: { changes: [{ version: 2, action: 'edit', actor: 'blair@example.com', kind: 'person', reason: 'Other work', at: '2026-01-05T10:00:00.000Z', fields: [{ field: 'statusPages', old: [], new: theirs }] }] },
  }));
  await page.getByLabel('Status pages, entry 1').fill('https://status.example.org/');
  await page.getByLabel(/^Reason for this change/).fill('Checked');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByLabel(/^What is stored now/).locator('..')).toHaveText(['What is stored now:', ...theirs].join('\n'), { useInnerText: true });
  await check(page, 'contacts-conflict', isMobile, project.name);
});
