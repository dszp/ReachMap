import { expect, settle, test } from './test.ts';

// Colors make no difference to these, so playwright.config.ts runs them in light mode only.

test('the search text stays out of the address, and an unknown API address answers with JSON', async ({ page, request }) => {
  await page.goto('/');
  await page.getByRole('searchbox').fill('parent');
  await expect(page.getByText(/^1 of \d+ vendors match$/)).toBeVisible();
  expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe('/');
  const answer = await request.get('/api/nope');
  expect([answer.status(), await answer.json()]).toEqual([404, { error: expect.any(String) }]);
});
test('the sheet: focus stays inside, returns to the link, and the page keeps its place', async ({ page, isMobile }) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 400 });
  await page.goto('/vendors/parentco');
  await settle(page);
  const link = page.getByRole('link', { name: '=1+1 to Desk' });
  await link.scrollIntoViewIfNeeded();
  await link.focus();
  const place = await page.evaluate(() => window.scrollY);
  expect(place, 'scrolled, or there is no place to keep').toBeGreaterThan(50);
  await page.keyboard.press('Enter');
  const sheet = page.getByRole('dialog', { name: '=1+1 to Desk' });
  await expect(sheet).toBeVisible();
  const view = page.viewportSize()!;
  // It slides in, so its place is right only after a moment.
  await expect.poll(async () => {
    const box = (await sheet.boundingBox())!;
    return isMobile ? [box.x, box.width, Math.round(box.y + box.height)] : [Math.round(box.x + box.width), box.y, box.height];
  }, isMobile ? 'at the bottom' : 'at the right').toEqual(isMobile ? [0, view.width, view.height] : [view.width, 0, view.height]);
  expect(await page.evaluate(() => window.scrollY), 'place under the sheet').toBe(place);
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    expect(await sheet.evaluate((e) => e.contains(document.activeElement)), `Tab ${i + 1}`).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(link).toBeFocused();
  expect(await page.evaluate(() => window.scrollY), 'place').toBe(place);
  await page.goForward();
  await expect(sheet).toBeVisible();
  await page.goBack();
  await expect(sheet).toHaveCount(0);
});
test('Back returns to the place in a list, and a new page starts at its top', async ({ page }) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 300 });
  await page.goto('/');
  await settle(page);
  const link = page.getByRole('link', { name: 'ParentCo' });
  await link.scrollIntoViewIfNeeded();
  const place = await page.evaluate(() => window.scrollY);
  expect(place).toBeGreaterThan(100);
  await link.click();
  await expect(page.getByRole('heading', { level: 1, name: 'ParentCo' })).toBeVisible();
  expect(await page.evaluate(() => window.scrollY), 'top').toBe(0);
  await expect(page.getByRole('main')).toBeFocused();
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Vendors' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(place);
});
test('the keyboard reaches everything, and focus is visible', async ({ page }) => {
  await page.goto('/');
  await settle(page);
  const controls = await page.locator('a, button, input, select').count();
  for (let i = 0; i < controls; i++) {
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => {
      const { outlineStyle, outlineWidth } = getComputedStyle(document.activeElement!);
      return { tag: document.activeElement!.tagName, text: document.activeElement!.textContent, outline: `${outlineStyle} ${outlineWidth}` };
    });
    expect(focused.tag, `control ${i + 1}`).toMatch(/^(A|BUTTON|INPUT|SELECT)$/);
    expect(focused.outline, `${focused.tag} ${focused.text}`).toBe('solid 3px');
  }
});
test('without motion for those who ask for that', async ({ page }) => {
  const animation = async () => {
    await page.goto('/vendors/parentco?connection=docs-reader');
    return page.getByRole('dialog').evaluate((e) => getComputedStyle(e).animationName);
  };
  expect(await animation()).toBe('sheet-in');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await animation()).toBe('none');
});
