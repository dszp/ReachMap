import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { check } from './check.ts';
import { expect, settle, test } from './test.ts';

const FOLDER = 'test-results/export';
const run = (command: string, ...args: string[]) => {
  const { status, stdout, error } = spawnSync(command, args, { encoding: 'utf8', timeout: 120_000, maxBuffer: 1e8 });
  if (error || status) throw error ?? new Error(`${command} failed`);
  return stdout;
};
type Word = { text: string; box: [x1: number, y1: number, x2: number, y2: number] };
/** The size of each page of a PDF, and where its words are. In points. */
const pagesOf = (file: string): { w: number; h: number; words: Word[]; text: string }[] =>
  run('pdftotext', '-bbox', file, '-').split('<page ').slice(1).map((page) => {
    const [, w, h] = /width="([\d.]+)" height="([\d.]+)"/.exec(page)!.map(Number);
    const words = [...page.matchAll(/<word xMin="([-\d.]+)" yMin="([-\d.]+)" xMax="([-\d.]+)" yMax="([-\d.]+)">(.*?)<\/word>/g)].map(([, a, b, c, d, text]): Word => ({ text: text!, box: [a, b, c, d].map(Number) as Word['box'] }));
    return { w: w!, h: h!, words, text: words.map(({ text }) => text).join(' ') };
  });
const openPrint = async (page: Page) => {
  await page.goto('/print');
  await settle(page);
  await expect(page.getByRole('img').first()).toBeVisible();
};
const choose = async (page: Page, ...names: string[]) => {
  await page.getByRole('button', { name: 'Choose none' }).click();
  await expect(page.getByRole('img')).toHaveCount(0);
  for (const name of names) await page.getByRole('checkbox', { name, exact: true }).check();
  await expect(page.getByRole('img').first()).toBeVisible();
};

test('the Export page and the print page look right', async ({ page, isMobile }, { project }) => {
  await page.goto('/');
  await settle(page);
  await page.getByRole('link', { name: 'Export' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Export' })).toBeVisible();
  await check(page, 'export', isMobile, project.name);
  await page.getByRole('link', { name: 'Print flowchart' }).click();
  await expect(page.getByRole('img', { name: 'Overview of systems, sheet 1' })).toBeVisible();
  await check(page, 'print', isMobile, project.name);
});

/** Says in the output that a check didn't run, because a skipped test doesn't. */
const reasonNotToRun = (what: string, ...tools: [command: string, flag: string][]): string | undefined => {
  for (const [command, flag] of tools) {
    const { status, stderr, error } = spawnSync(command, [flag], { encoding: 'utf8', timeout: 60_000 });
    if (status === 0) continue;
    const reason = `NOT CHECKED: ${what}. "${command} ${flag}" failed: ${error?.message ?? (stderr.trim().split('\n').at(-1) || `status ${status}`)}`;
    console.warn(reason);
    return reason;
  }
};
/** The sheets whose columns are on two pages beside each other, each with a word that only its first or its second has. */
const TWO_PAGES = { Connections: ['How to turn it off', 'Evidence of last use'], Vendors: ['Category', 'Security contact'], Contracts: ['Notice period', 'Due diligence link'] };
/** The height of a line of the workbook's font, for each point of its size. */
const LINE_HEIGHT = 1.2207;
const SHEETS = ['About', 'Systems', 'Connections', 'Flow', 'Data held', 'Vendors', 'Contracts'];

test('the workbook opens elsewhere, and prints on Letter paper with its date on each page', async ({ page }, { project }) => {
  test.skip(project.name !== 'desktop-light', 'the same everywhere');
  test.setTimeout(240_000);
  await page.goto('/export');
  await settle(page);
  mkdirSync(FOLDER, { recursive: true });
  for (const name of ['workbook', 'workbook-findings']) {
    if (name === 'workbook-findings') await page.getByRole('checkbox', { name: /^Include findings/ }).check();
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download Excel workbook' }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toMatch(/^reachmap-\d{4}-\d\d-\d\d-\d{4}\.xlsx$/);
    await expect(page.getByText(/^Downloaded reachmap-/)).toBeVisible();
    await download.saveAs(`${FOLDER}/${name}.xlsx`);
  }
  const reason = reasonNotToRun('how the workbook opens and prints in LibreOffice', ['soffice', '--version'], ['pdftotext', '-v']);
  test.skip(reason !== undefined, reason);
  for (const name of ['workbook', 'workbook-findings']) {
    run('soffice', `-env:UserInstallation=file://${process.cwd()}/test-results/office`, '--headless', '--convert-to', 'pdf', '--outdir', FOLDER, `${FOLDER}/${name}.xlsx`);
    const pages = pagesOf(`${FOLDER}/${name}.pdf`);
    const found = new Set<string>();
    for (const [i, { w, h, words, text }] of pages.entries()) {
      const where = `${name}, page ${i + 1}`;
      expect([Math.round(w), Math.round(h)], where).toEqual([792, 612]);
      const sheet = /ReachMap: (About|Systems|Connections|Flow|Data held|Vendors|Contracts)/.exec(text)?.[1];
      expect(sheet, `${where} has the name of its sheet`).toBeTruthy();
      expect(text, where).toMatch(/Made \d+ \w{3} \d{4}, \d\d:\d\d E[SD]T/);
      expect(text, where).toContain(`Page ${i + 1} of ${pages.length}`);
      if (sheet !== 'About') expect(text, `${where} repeats the first row`).toMatch(sheet! in TWO_PAGES ? /How to turn it off|Category|Notice period|A source/ : /A source/);
      // The rest up to 8 is for the rounding in the PDF. Other alphabets come from other fonts, with lines of another height.
      for (const { text: word, box } of words.filter(({ text: word }) => /^[!-~]+$/.test(word))) expect((box[3] - box[1]) / LINE_HEIGHT, `${where}: points of "${word}"`).toBeGreaterThanOrEqual(7.95);
      for (const { box: [, top, right] } of words.filter(({ text: word }) => word === 'admin')) {
        const next = words.filter(({ text: word, box }) => /^(?:En|Dis)abled$/.test(word) && box[0] >= right - 1 && Math.abs(box[1] - top) < 2).map(({ box }) => box[0]);
        if (next.length) expect(Math.min(...next) - right, `${where}: space between "Full or admin" and the status`).toBeGreaterThan(4);
      }
      found.add(sheet!);
    }
    expect([...found], `${name}: each sheet has a page`).toEqual(SHEETS);
    const all = pages.map(({ text }) => text).join(' ');
    for (const text of ['=1+1', '1200', '1350', 'LAST-STEP', '(continued)']) expect(all, `${name}: ${text}`).toContain(text);
    // Beside each page of these is one with the same names and the other columns.
    for (const [sheet, [first, second]] of Object.entries(TWO_PAGES)) {
      const own = pages.filter(({ text }) => text.includes(`ReachMap: ${sheet}`));
      const halves = [own.filter(({ text }) => text.includes(first!)), own.filter(({ text }) => text.includes(second!))] as const;
      expect(halves.map(({ length }) => length), `${name}, ${sheet}: as many of both, and no others`).toEqual([own.length / 2, own.length / 2]);
      for (const [i, { words }] of halves[1].entries()) expect(words.filter(({ box }) => box[0] < 60).length, `${name}, ${sheet}: names on second page ${i + 1}`).toBeGreaterThan(1);
    }
  }
});

test('the flowchart prints without anything cut off', async ({ page }, { project }) => {
  test.skip(project.name !== 'desktop-light', 'paper is the same everywhere');
  const reason = reasonNotToRun('whether the printed flowchart is cut off', ['pdftotext', '-v']);
  test.skip(reason !== undefined, reason);
  test.setTimeout(120_000);
  await openPrint(page);
  mkdirSync(FOLDER, { recursive: true });
  for (const [name, chart, ends] of [['overview', 'Overview of systems', 0], ['docs', 'Docs', -1], ['55', 'Busy Hub', 55], ['100', 'Hundred Hub', 100]] as const) {
    await choose(page, chart);
    const title = ends ? `Connections of ${chart}` : chart;
    const sheets = await page.getByRole('img').count();
    if (ends > 0) expect(sheets, name).toBeGreaterThan(2);
    const file = `${FOLDER}/flowchart-${name}.pdf`;
    await page.pdf({ path: file, preferCSSPageSize: true });
    const pages = pagesOf(file);
    expect(pages.length, `${name}: the sheets, and a table`).toBeGreaterThan(sheets);
    for (const [i, { w, h, words, text }] of pages.entries()) {
      const where = `${name}, page ${i + 1}`;
      expect([Math.round(w), Math.round(h)], where).toEqual([792, 612]);
      expect(text, where).toContain(i < sheets ? `Sheet ${i + 1} of ${sheets}` : `${title}, table`);
      expect(text, where).toContain(title);
      expect(text, where).toMatch(/Made \d+ \w{3} \d{4}, \d\d:\d\d E[SD]T by /);
      expect(text, where).toContain(`Page ${i + 1} of ${pages.length}`);
      if (i < sheets) expect(text, where).toContain('Left out:');
      const cut = words.filter(({ box: [x1, y1, x2, y2] }) => x1 < 28 || y1 < 28 || x2 > w - 28 || y2 > h - 8);
      expect(cut, `${where}: words in the margin`).toEqual([]);
    }
    const drawn = pages.slice(0, sheets).map(({ text }) => text).join(' ');
    if (ends > 0) expect(drawn.match(/Example Vendor|Another Vendor/g)!.length, `${name}: boxes`).toBeGreaterThanOrEqual(ends);
    if (ends === -1) expect(pages[1]!.text, 'what a source reported').toMatch(/\* demo-pull reported: Can change data, on/);
    if (ends === 100) expect(pages[sheets]!.text, 'a row that is longer than a page starts below the head').toContain('1. Open the settings page 1.');
    if (ends === 100) expect(pages.slice(sheets).map(({ text }) => text).join(' '), 'steps in full').toContain('LAST-STEP');
  }
  await choose(page, 'Hundred Hub');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: /^Download SVG of Connections of Hundred Hub, sheet 1 / }).click();
  await (await downloading).saveAs(`${FOLDER}/flowchart.svg`);
  expect(readFileSync(`${FOLDER}/flowchart.svg`, 'utf8')).toMatch(/^<svg /);
});

test('every chart prints, and the whole flowchart is ready in seconds', async ({ page }, { project }) => {
  test.skip(project.name !== 'desktop-light', 'paper is the same everywhere');
  const start = Date.now();
  await openPrint(page);
  expect(Date.now() - start).toBeLessThan(10_000);
  await page.pdf({ path: 'test-results/export-all.pdf', preferCSSPageSize: true });
});
