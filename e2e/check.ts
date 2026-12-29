import AxeBuilder from '@axe-core/playwright';
import { type Page, expect } from '@playwright/test';

/** A long text in a one-line field scrolls inside it, as it does everywhere. A chart that is wider than the page can be moved, and says so. */
export const fitsWidth = async (page: Page) => {
  const wide = await page.evaluate(() => {
    const limit = document.documentElement.clientWidth;
    const inside = [...document.querySelectorAll('body *:not(input)')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible' && e.clientWidth > 1 && !e.matches('.chart[data-wider] > .react-flow'));
    return { page: document.documentElement.scrollWidth - limit, inside: inside.map((e) => e.outerHTML.slice(0, 120)) };
  });
  expect(wide, 'no sideways scrolling, of the page or inside it').toEqual({ page: 0, inside: [] });
};
const isAccessible = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
};
/** Every control that a finger can hit. A checkbox or a radio button counts with its label. */
const hasLargeTargets = async (page: Page) => {
  const small = await page.evaluate(() => [...document.querySelectorAll('a, button, input, select, textarea')].flatMap((control) => {
    const target = control.matches('input[type=checkbox], input[type=radio]') ? control.closest('label')! : control;
    const { width, height } = target.getBoundingClientRect();
    return width === 0 || (width >= 44 && height >= 44) ? [] : [`${target.textContent || target.outerHTML.slice(0, 80)}: ${width} x ${height}`];
  }));
  expect(small, 'targets under 44 px').toEqual([]);
  const text = await page.evaluate(() => [...document.querySelectorAll('input:not([type=checkbox], [type=radio]), select, textarea')].map((field) => parseFloat(getComputedStyle(field).fontSize)));
  for (const size of text) expect(size, 'a field that iOS would zoom in on').toBeGreaterThanOrEqual(16);
};
/** Checks what holds for every page, form and notice, then takes its picture. */
export const check = async (page: Page, name: string, isPhone: boolean, project: string) => {
  // A sheet that is still sliding in is see-through and out of place.
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
  await fitsWidth(page);
  await isAccessible(page);
  if (isPhone) await hasLargeTargets(page);
  await page.screenshot({ path: `test-results/screenshots/${name}-${project}.png`, fullPage: true });
};
