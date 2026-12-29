import type { Locator, Page } from '@playwright/test';
import { check } from './check.ts';
import { expect, settle, test, withReports } from './test.ts';

const chart = (page: Page) => page.getByRole('group', { name: /^Chart of/ });
const ready = async (page: Page, path: string) => {
  await page.goto(path);
  await settle(page);
  await expect(chart(page).getByRole('button').first()).toBeVisible();
};
/** The chart may be under the bar on top. A finger or a mouse then hits something else. */
const press = async (target: Locator, isMobile: boolean) => {
  await target.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await (isMobile ? target.tap() : target.click());
};
const boxOf = async (target: Locator) => (await target.boundingBox())!;
const closeSheet = async (page: Page) => {
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
};

for (const [name, path, ends] of [['chart-map', '/map', undefined], ['chart-55', '/systems/busy', 55], ['chart-1', '/systems/single', 1]] as const) {
  test(`${name}: looks right, and shows what is behind a box and a line`, async ({ page, isMobile }, { project }) => {
    await ready(page, path);
    if (ends) {
      const boxes = await chart(page).getByRole('button', { name: /^(Example|Averylong).*, vendor, / }).count();
      const hidden = Number.parseInt(await page.getByText(/^\d+ sign-in-only connections? hidden$/).textContent({ timeout: 500 }).catch(() => '0') ?? '0', 10);
      expect(boxes + hidden - (ends === 55 ? 1 : 0), 'ends that are drawn or counted. One of the hidden is with a system').toBe(ends);
    }
    await check(page, name, isMobile, project.name);
    const line = chart(page).getByRole('button', { name: /\d connections?\b/ }).nth(1).or(chart(page).getByRole('button', { name: /connections?$/ })).first();
    await press(line, isMobile);
    await expect(page.getByRole('dialog').getByText('How to turn it off').first()).toBeVisible();
    await check(page, `${name}-line`, isMobile, project.name);
    await closeSheet(page);
    await expect(line, 'the focus is back').toBeFocused();
    await press(chart(page).getByRole('button', { name: /, (system|vendor)\b/ }).first(), isMobile);
    await expect(page.getByRole('dialog').getByRole('heading', { name: /kinds? of data$/ })).toBeVisible();
    await check(page, `${name}-box`, isMobile, project.name);
  });
}
test('a box says what data it holds', async ({ page, isMobile }, { project }) => {
  await ready(page, '/systems/desk');
  await press(chart(page).getByRole('button', { name: /^Desk, system/ }), isMobile);
  const sheet = page.getByRole('dialog');
  for (const text of ['Tickets', 'Confidential', '1,200', '1,350', 'Contacts', 'Not counted']) await expect(sheet.getByText(text, { exact: true }).first(), text).toBeVisible();
  await check(page, 'chart-data', isMobile, project.name);
});
for (const isDoubted of [false, true]) test(`no label${isDoubted ? ' with a report that differs' : ''} loses its access level, its count, "disabled" or "hidden", at any width`, async ({ page, isMobile }, { project }) => {
  if (isDoubted) await withReports(page, (map) => map.connections.map((c) => ({ entity: 'connection', entityId: c.id!, field: 'status', source: 'demo-pull', value: 'unknown', observedAt: '2026-01-03T06:00:00.000Z' })));
  for (const width of isMobile ? [360] : [1280, 1000, 600]) {
    await page.setViewportSize({ width, height: 800 });
    for (const [name, path] of [['chart-map', '/map'], ['chart-55', '/systems/busy'], ['chart-vendor', '/vendors/many-2']] as const) {
      await ready(page, path);
      const labels = await chart(page).locator('button[data-chart*="|"]').evaluateAll((buttons) => buttons.map((button) => {
        const box = button.getBoundingClientRect();
        const all = [...button.querySelectorAll<HTMLElement>('[aria-hidden] > span')];
        const parts = all.slice(0, -1);
        return {
          name: button.querySelector('.sr-only')!.textContent, words: parts.map((part) => part.textContent).join(' '),
          isCut: parts.some((part) => part.scrollWidth > part.clientWidth || part.getBoundingClientRect().bottom > box.bottom),
          isLastOutside: all.at(-1)!.getBoundingClientRect().bottom > box.bottom,
        };
      }));
      expect(labels.length, path).toBeGreaterThan(2);
      for (const label of labels) {
        expect(label.isCut, `${label.name}, ${width} px`).toBe(false);
        expect(label.isLastOutside, `${label.name}, direction, ${width} px`).toBe(false);
        expect(label.words.includes('disabled'), `${label.name} says "disabled"`).toBe(label.name.includes('disabled'));
        expect(label.words.includes('hidden'), `${label.name} says "hidden"`).toBe(label.name.includes('hidden'));
        expect(label.words, label.name).toMatch(/\d connections?/);
        expect(label.words.startsWith('* '), `${label.name} has the mark`).toBe(isDoubted);
        expect(label.name.endsWith(', a source disagrees'), label.name).toBe(isDoubted);
      }
      if (name === 'chart-map') expect(labels.map((label) => label.name), 'the longest').toContainEqual(expect.stringMatching(/2 connections, all disabled, 1 disabled and 1 other hidden(, a source disagrees)?$/));
      const room = await chart(page).locator('button[data-chart*="|"]').evaluateAll((buttons) => buttons.map((button) => {
        // A label on a box connected to itself is as narrow as the box while it hides nothing.
        const [a, b] = button.getAttribute('data-chart')!.split('|');
        const isNarrow = a === b && button.querySelectorAll('[aria-hidden] > span').length === 3;
        const part = button.querySelectorAll<HTMLElement>('[aria-hidden] > span')[1]!;
        const text = part.textContent;
        part.textContent = isNarrow ? '9 disabled and 9 others hidden' : '99 disabled and 99 others hidden';
        const fits = part.scrollWidth <= part.clientWidth;
        part.textContent = text;
        return fits;
      }));
      expect(room, `room for more hidden ones, ${width} px`).not.toContain(false);
      if (width === 1000) await check(page, `${name}-1000${isDoubted ? '-reported' : ''}`, isMobile, project.name);
    }
  }
});
test('a line whose only connection in use is hidden is not dashed, and its sheet says so', async ({ page, isMobile }, { project }) => {
  for (const width of isMobile ? [360] : [1280, 1000]) {
    await page.setViewportSize({ width, height: 800 });
    await ready(page, '/systems/files');
    const label = chart(page).getByRole('button', { name: /^Files.*Backup.*2 connections, all disabled, 1 disabled and 1 other hidden$/ });
    await expect(label).toBeVisible();
    const dashes = chart(page).locator('[stroke-dasharray]');
    await expect(dashes, 'while one in use is hidden').toHaveCount(0);
    const gray = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement('i'));
      probe.style.color = 'var(--muted-foreground)';
      const { color } = getComputedStyle(probe);
      probe.remove();
      return color;
    });
    expect(await label.evaluate((element) => getComputedStyle(element).borderLeftColor), 'edge of the label').toBe(gray);
    expect(await chart(page).locator('[data-level=neutral] path[stroke="var(--hue)"]').evaluateAll((paths) => paths.map((path) => getComputedStyle(path).stroke)), 'the line').toEqual([gray]);
    await check(page, `chart-hidden-${width}`, isMobile, project.name);
    await press(label, isMobile);
    await expect(page.getByRole('dialog').getByText('2 more connections on this line are hidden: 1 enabled, 1 disabled. The switches above the chart show them.')).toBeVisible();
    await expect(page.getByRole('dialog').getByText(/^Gray line/).first()).toBeVisible();
    await check(page, `chart-hidden-sheet-${width}`, isMobile, project.name);
    await closeSheet(page);
  }
});
test('the sheet of a line with a disabled connection and an unknown direction, and the one for an old address', async ({ page, isMobile }, { project }) => {
  for (const width of isMobile ? [360] : [1280, 1000]) {
    await page.setViewportSize({ width, height: 800 });
    await ready(page, '/systems/phones');
    await press(chart(page).getByRole('button', { name: /^Reports.*some directions unknown, can read data, 3 connections, 1 disabled$/ }), isMobile);
    const sheet = page.getByRole('dialog');
    for (const text of ['3 connections, 1 disabled', 'Disabled connections are left out of the access level and the direction above. Their data is included.']) await expect(sheet.getByText(text), text).toBeVisible();
    await expect(sheet.getByText('Example Vendor 2').first()).toBeVisible();
    await check(page, `chart-mixed-${width}`, isMobile, project.name);
    await page.goto('/map?chart=nothing');
    await expect(sheet.getByRole('alert')).toHaveText('This is no longer in the chart.');
    await expect(page).toHaveURL(/\/map$/);
    await check(page, `chart-gone-${width}`, isMobile, project.name);
  }
});
test('a chart that is wider than the page says how to move it, and the mouse moves it', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a phone has one column');
  await ready(page, '/map');
  await expect(page.locator('.chart[data-wider]')).toBeVisible();
  await expect(page.getByText('Drag the chart to move it sideways.')).toBeVisible();
  const right = async () => Math.max(...await chart(page).getByRole('button').evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().right)));
  const limit = (await boxOf(chart(page))).x + (await boxOf(chart(page))).width;
  expect(await right(), 'cut off at first').toBeGreaterThan(limit);
  await chart(page).evaluate((element) => element.scrollIntoView({ block: 'center' }));
  const { x, y, width, height } = await boxOf(chart(page));
  await page.mouse.move(x + width - 200, y + height - 20);
  await page.mouse.down();
  await page.mouse.move(x + 100, y + height - 20, { steps: 10 });
  await page.mouse.up();
  await expect.poll(right, 'all of it can be reached').toBeLessThanOrEqual(limit + 1);
});
test('a chart uses the width of the page', async ({ page, isMobile }) => {
  test.skip(isMobile, 'has one width');
  for (const [width, columns] of [[1280, 4], [1000, 3], [600, 2], [500, 1]] as const) {
    await page.setViewportSize({ width, height: 800 });
    await ready(page, '/systems/busy');
    const lefts = await chart(page).getByRole('button', { name: /, vendor, / }).evaluateAll((buttons) => buttons.map((button) => Math.round(button.getBoundingClientRect().left)));
    expect(new Set(lefts).size, `columns at ${width} px`).toBe(columns);
  }
});
test('every text of a phone can be read, and nothing covers a box', async ({ page, isMobile }) => {
  await ready(page, '/systems/busy');
  const found = await chart(page).getByRole('button').evaluateAll((buttons) => buttons.map((button) => {
    const { width, height, left, top } = button.getBoundingClientRect();
    button.scrollIntoView({ block: 'center' });
    const now = button.getBoundingClientRect();
    const zoom = width / (button as HTMLElement).offsetWidth;
    return {
      name: button.querySelector('.sr-only')!.textContent, size: Math.min(...[...button.querySelectorAll('[aria-hidden] span')].map((span) => parseFloat(getComputedStyle(span).fontSize) * zoom)), height, left, top,
      isOnTop: button.contains(document.elementFromPoint(now.x + now.width / 2, now.y + now.height / 2)),
    };
  }));
  expect(found.length).toBeGreaterThan(80);
  for (const { name, size, isOnTop } of found) {
    expect(size, `text of ${name}`).toBeGreaterThanOrEqual(isMobile ? 12 : 11);
    expect(isOnTop, `${name} can be hit`).toBe(true);
  }
});
test('a line can be hit beside its label', async ({ page, isMobile }) => {
  await ready(page, '/systems/single');
  const label = chart(page).getByRole('button', { name: 'Example Vendor 1 to Single, full or admin access, 1 connection' });
  await label.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  const { x, y, height } = await boxOf(label);
  if (isMobile) await page.touchscreen.tap(x - 12, y + height / 2 + 8);
  else await page.mouse.click(x - 12, y + height / 2 + 8);
  await expect(page.getByRole('dialog', { name: 'Example Vendor 1 to Single' })).toBeVisible();
  await closeSheet(page);
  await expect(label).toBeFocused();
});

type Finger = { x: number; y: number };
/** Moves fingers as a touch screen does. */
const swipe = async (page: Page, from: Finger[], to: Finger[]) => {
  const client = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: Finger[]) => client.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((point, id) => ({ ...point, id })) });
  await send('touchStart', from);
  for (let i = 1; i <= 10; i++) await send('touchMove', from.map((point, n) => ({ x: point.x + ((to[n]!.x - point.x) * i) / 10, y: point.y + ((to[n]!.y - point.y) * i) / 10 })));
  await send('touchEnd', []);
};
const zoomOf = (page: Page) => page.locator('.react-flow__viewport').evaluate((element) => new DOMMatrix(getComputedStyle(element).transform).a);

test('one finger scrolls the page, and two zoom the chart', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'needs a touch screen');
  await ready(page, '/systems/busy');
  await chart(page).evaluate((element) => element.scrollIntoView({ block: 'start' }));
  // Beside the boxes, on a line, and on a box.
  for (const x of [12, 40, 200]) {
    const before = await page.evaluate(() => window.scrollY);
    await swipe(page, [{ x, y: 600 }], [{ x, y: 300 }]);
    await expect.poll(() => page.evaluate(() => window.scrollY), `from x ${x}`).toBeGreaterThan(before + 200);
  }
  expect(await zoomOf(page), 'zoom').toBe(1);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // Until the page rests, Chrome keeps the fingers for scrolling, and says so in the console.
  await page.evaluate(async () => {
    for (let last = -1; last !== window.scrollY; ) {
      last = window.scrollY;
      await new Promise((resolve) => { setTimeout(resolve, 200); });
    }
  });
  // How far a swipe carries on varies, so the chart can be above the screen by now.
  await chart(page).evaluate((element) => element.scrollIntoView({ block: 'start' }));
  await swipe(page, [{ x: 150, y: 400 }, { x: 210, y: 400 }], [{ x: 60, y: 400 }, { x: 300, y: 400 }]);
  await expect.poll(() => zoomOf(page)).toBeGreaterThan(1.5);
  await expect(page.getByRole('button', { name: 'Reset the zoom' })).toBeEnabled();
  expect(await page.evaluate(() => [window.visualViewport!.scale, document.documentElement.scrollWidth - document.documentElement.clientWidth]), 'the page itself').toEqual([1, 0]);
});
test('buttons zoom, and the mouse wheel scrolls the page', async ({ page, isMobile }) => {
  await ready(page, '/systems/busy');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(() => zoomOf(page)).toBeCloseTo(1.25);
  await page.getByRole('button', { name: 'Reset the zoom' }).click();
  await expect.poll(() => zoomOf(page)).toBe(1);
  if (isMobile) return;
  await chart(page).evaluate((element) => element.scrollIntoView({ block: 'start' }));
  const before = await page.evaluate(() => window.scrollY);
  await page.mouse.move(600, 400);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before + 200);
  expect(await zoomOf(page)).toBe(1);
});
test('the keyboard reaches a box that is out of view', async ({ page, isMobile }) => {
  await ready(page, '/systems/busy');
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Zoom in' }).click();
  const all = chart(page).getByRole('button');
  await all.first().focus();
  for (let i = 1; i < 9; i++) await page.keyboard.press('Tab');
  const target = all.nth(8);
  await expect(target).toBeFocused();
  const { x, width } = await boxOf(target);
  if (!isMobile) expect(x, 'left').toBeGreaterThanOrEqual(0);
  expect(x, 'in view').toBeLessThan(page.viewportSize()!.width - Math.min(width, 100));
  await expect(target).toBeInViewport();
});
test('paper has the list and not the chart', async ({ page }) => {
  await ready(page, '/systems/busy');
  await page.emulateMedia({ media: 'print' });
  await expect(chart(page)).toBeHidden();
  await expect(page.getByRole('article').first()).toBeVisible();
});
