import type { Page } from '@playwright/test';
import { expect } from './test.ts';

/** Rows whose neighbors start at the same height stand side by side. */
export const isOnePerRow = async (page: Page) => {
  const beside = await page.evaluate(() => [...document.querySelectorAll('[data-one-per-row] :is(ul, ol, .grid, dl)')].flatMap((list) => {
    const tops = [...list.children].filter((item) => item.getBoundingClientRect().height > 0).map((item) => ({ item, box: item.getBoundingClientRect() }));
    // The short words for kinds of data in a card stand in a line, as a sentence does.
    return list.matches('.flex') ? [] : tops.flatMap(({ item, box }, i) => (i > 0 && box.top < tops[i - 1]!.box.bottom - 1 ? [item.textContent!.slice(0, 60)] : []));
  }));
  expect(beside, 'side by side').toEqual([]);
};
