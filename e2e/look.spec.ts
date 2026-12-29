import type { Page } from '@playwright/test';
import { check, fitsWidth } from './check.ts';
import { PAGES, expect, settle, test } from './test.ts';

const lookFor = async (page: Page, text: string) => {
  await page.getByRole('searchbox').fill(text);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByRole('status', { name: 'Result' })).toContainText('match');
};
/** The cards that a phone's lists are made of, but for the two vendors with long names. */
const hasShortCards = async (page: Page) => {
  const cards = await page.evaluate(() => [...document.querySelectorAll('.card:has([data-slot=facts])')].map((card) => ({ text: card.textContent, height: card.getBoundingClientRect().height })));
  const typical = cards.filter(({ text }) => !/^(Avery|Example Vendor with a name)/.test(text));
  expect(typical.length, 'cards').toBeGreaterThan(1);
  // The words of an access level can need a second line. A notice under the name, or a report that differs, has its own line or two under the three, or under four if the steps to turn a connection off are missing.
  for (const { text, height } of typical) expect(height, text).toBeLessThanOrEqual(/ reported|Marked as/.test(text) ? 205 : 145);
};
for (const [name, path] of Object.entries(PAGES)) {
  test(`${name}: a reload at its address works, and it looks right`, async ({ page, isMobile }, { project }) => {
    const response = await page.goto(path);
    expect(response!.headers()['content-security-policy'], 'the policy is on').toContain("script-src 'self'");
    await page.reload();
    await settle(page);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    if (name === 'lookup') await lookFor(page, 'parentco');
    if (isMobile && ['vendors', 'systems', 'vendor', 'system'].includes(name)) await hasShortCards(page);
    await check(page, name, isMobile, project.name);
    if (isMobile) return;
    // The narrowest screen that gets the wide layout.
    await page.setViewportSize({ width: 768, height: 800 });
    // The page learns of its new width when the browser draws the next frame, and then lays out the chart again.
    await page.evaluate(() => new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(resolve)); }));
    await fitsWidth(page);
  });
}
test('other states look right', async ({ page, isMobile }, { project }) => {
  await page.goto('/vendors/long?connection=long-desk');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog').getByText('No credentials are linked.')).toBeVisible();
  await check(page, 'sheet', isMobile, project.name);
  await page.goto('/vendors/gone');
  await expect(page.getByText('This vendor is archived.')).toBeVisible();
  await settle(page);
  await check(page, 'archived', isMobile, project.name);
  await page.goto('/');
  await page.getByLabel('Show archived').check();
  await page.getByRole('searchbox').fill('gone');
  await expect(page.getByText(/^1 of \d+ vendors match$/)).toBeVisible();
  await check(page, 'filtered', isMobile, project.name);
  await page.getByRole('searchbox').fill('avery');
  await expect(page.getByText(/^1 of \d+ vendors match$/)).toBeVisible();
  // Cut off, the mark would still count as visible. It must be inside the line that holds it.
  const isCutOff = await page.getByText('Archived', { exact: true }).evaluateAll((marks) => marks.map((mark) => {
    const line = mark.closest('.line-clamp-1');
    return line !== null && mark.getBoundingClientRect().bottom > line.getBoundingClientRect().bottom + 1;
  }));
  expect(isCutOff, 'the mark of the archived contract').toEqual(isMobile ? [false] : [false, false]);
  await page.goto('/lookup');
  await page.getByRole('searchbox').fill('nothing like this');
  await page.getByRole('searchbox').press('Enter');
  await expect(page.getByRole('status', { name: 'Result' })).toHaveText('No vendor or system matches “nothing like this”.');
  await check(page, 'no-match', isMobile, project.name);
  await page.goto('/lookup');
  await lookFor(page, 'c');
  await expect(page.getByRole('region', { name: 'ParentCo' }).getByRole('list', { name: 'Its systems that match' })).toBeVisible();
  await check(page, 'lookup-systems', isMobile, project.name);
  await page.goto('/nope');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await check(page, 'not-found', isMobile, project.name);
});
test('problems look right', async ({ page, isMobile, allowed }, { project }) => {
  allowed.problems.push(/^console: Failed to load resource/);
  await page.goto('/lookup');
  await settle(page);
  await page.route('**/api/**', (route) => route.abort());
  await page.getByRole('searchbox').fill('parentco');
  await page.getByRole('searchbox').press('Enter');
  await expect(page.getByText("The search didn't finish, so there may be matches.")).toBeVisible();
  await check(page, 'lookup-failed', isMobile, project.name);
  await page.unroute('**/api/**');
  // What Access does when a sign-in has ended.
  await page.route('**/api/**', (route) => route.fulfill({ status: 302, headers: { location: 'https://login.example.com/' } }));
  await page.getByRole('main').getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('alert')).toContainText('Your sign-in ended.');
  await expect(page.getByRole('searchbox'), 'the typed text stays').toHaveValue('parentco');
  await check(page, 'signed-out', isMobile, project.name);
  await page.unroute('**/api/**');
  await lookFor(page, 'parentco');
  await page.route('**/api/**', (route) => route.abort());
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByText(/^Old result, found \d/)).toBeVisible();
  await expect(page.getByText("The search didn't finish, so there may be other matches.")).toBeVisible();
  await check(page, 'lookup-old', isMobile, project.name);
});

test('the lookup prints in black on white, with the date and without controls', async ({ page }, { project }) => {
  await page.goto('/lookup');
  await lookFor(page, 'parentco');
  await settle(page);
  await page.emulateMedia({ media: 'print' });
  for (const text of ['Data collected 2 Jan 2026', '1 vendor, 0 systems and 6 connections match “parentco”.', 'Full or admin']) await expect(page.getByText(text).first(), text).toBeVisible();
  await expect(page.getByText(/^Searched \d.* E[SD]T$/), "in the reader's time").toBeVisible();
  await expect(page.getByText('How to turn it off')).toHaveCount(6);
  for (const role of ['navigation', 'button', 'searchbox'] as const) await expect(page.getByRole(role), role).toHaveCount(0);
  const colors = await page.evaluate(() => [...new Set([...document.querySelectorAll('body, body *')].filter((e) => e.checkVisibility()).flatMap((e) => {
    const { color, backgroundColor } = getComputedStyle(e);
    return [`text ${color}`, `behind ${backgroundColor}`];
  }))].sort());
  expect(colors).toEqual(['behind rgb(255, 255, 255)', 'behind rgba(0, 0, 0, 0)', 'text rgb(0, 0, 0)']);
  await page.screenshot({ path: `test-results/screenshots/lookup-print-${project.name}.png`, fullPage: true });
  if (project.name === 'desktop-light') await page.pdf({ path: 'test-results/screenshots/lookup-print.pdf' });
});

for (const path of ['/vendors/parentco', '/systems/desk']) {
  test(`${path} prints the steps to turn each connection off`, async ({ page }, { project }) => {
    await page.goto(path);
    await settle(page);
    const steps = page.getByRole('article').getByText('How to turn it off');
    if (project.name.startsWith('phone')) await expect(steps.first(), 'a short card on screen').toBeHidden();
    await page.emulateMedia({ media: 'print' });
    const cards = await page.getByRole('article').count();
    expect(cards).toBeGreaterThan(1);
    for (let i = 0; i < cards; i++) await expect(page.getByRole('article').nth(i).getByText('How to turn it off'), `card ${i + 1}`).toBeVisible();
    await expect(page.getByText('Remove the key.').first()).toBeVisible();
    await page.screenshot({ path: `test-results/screenshots/print${path.replaceAll('/', '-')}-${project.name}.png`, fullPage: true });
  });
}

test('the name is at the top, and the pages take two lines at most', async ({ page }) => {
  for (const width of [390, 768, 1024, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    await expect(page).toHaveTitle('Vendors · ReachMap');
    await settle(page);
    const name = await page.getByRole('banner').getByText('ReachMap', { exact: true }).boundingBox();
    expect(name!.y, `${width}`).toBeLessThan(24);
    const tops = await page.getByRole('navigation', { name: 'Pages' }).getByRole('link').evaluateAll((links) => links.map((link) => link.getBoundingClientRect().top));
    expect(new Set(tops).size, `lines at ${width}`).toBeLessThanOrEqual(width < 640 ? 2 : 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `sideways at ${width}`).toBe(0);
    if (process.env.SHOTS_OUT) await page.screenshot({ path: `${process.env.SHOTS_OUT}/name-${width}.png`, clip: { x: 0, y: 0, width, height: 420 } });
  }
});
