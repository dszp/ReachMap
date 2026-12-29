import type { Page } from '@playwright/test';
import type { FlowchartAnswer, MapAnswer, SourceReport } from '../src/shared/api.ts';
import { check } from './check.ts';
import { expect, settle, test, withReports } from './test.ts';

const SOURCE = 'averyveryverylongsourcename-pull';
const report = (entity: SourceReport['entity'], entityId: string, field: string, value: SourceReport['value']): SourceReport => ({ entity, entityId, field, source: SOURCE, value, observedAt: '2026-01-03T06:00:00.000Z' });
const REPORTS = [
  report('vendor', 'long', 'website', 'https://averyveryverylongvendorname.example.com/another-website-with-a-long-path/index'),
  report('vendor', 'long', 'statusPages', ['a', 'b'].map((name) => `https://status.averyveryverylongvendorname.example.com/products/${name}/regions/north-america/current-status?view=all#incidents`)),
  report('vendor', 'long', 'supportContact', 'averyveryverylongotheraddress@averyveryverylongvendorname.example.com'),
  report('vendor_use', 'example-org:long', 'status', 'canceled by averyveryverylongcompanynamewithoutanyspaces'),
  report('connection', 'long-desk', 'accessLevel', 'admin'), report('connection', 'long-desk', 'status', 'disabled'), report('connection', 'long-desk', 'flow', 'forward'),
  report('connection', 'long-desk', 'dataTypes', ['tickets', 'anotherveryverylongkindofdatawithoutanyspaces']),
  report('connection', 'long-desk', 'turnOff', 'Open Admin > Apps.\nRemove the app named "averyveryverylongappnamewithoutanyspaces-0001".'),
];

const REPORTED = /^averyveryverylongsourcename-pull reported( for [^:]+)?: /;
const card = (page: Page) => page.getByRole('article').filter({ hasText: 'International Holdings to Desk' });
const TEXTS = ['Full or admin', 'Disabled', 'averyveryverylongappnamewithoutanyspaces-0001', 'International Holdings → Desk, on 3 Jan 2026', 'anotherveryverylongkindofdatawithoutanyspaces'];

test('a card shows what a source reported, on screen and on paper', async ({ page, isMobile }, { project }) => {
  await withReports(page, () => REPORTS);
  for (const [name, path] of [['vendor', '/vendors/long'], ['system', '/systems/desk'], ['lookup', '/lookup']] as const) {
    await page.emulateMedia({ media: 'screen' });
    await page.goto(path);
    if (name === 'lookup') await page.getByRole('searchbox').fill('avery');
    if (name === 'lookup') await page.getByRole('button', { name: 'Search' }).click();
    await settle(page);
    for (const media of ['screen', 'print'] as const) {
      await page.emulateMedia({ media });
      await expect(card(page)).toHaveCount(1);
      const reports = card(page).getByText(REPORTED).filter({ visible: true });
      await expect(reports, `${name}, ${media}`).toHaveCount(5);
      for (const text of TEXTS) await expect(card(page).getByText(text).filter({ visible: true }).first(), `${name}, ${media}: ${text}`).toBeVisible();
      for (const report of await reports.all()) {
        const isCut = await report.evaluate((p) => {
          const [own, box] = [p.getBoundingClientRect(), p.closest('article')!.getBoundingClientRect()];
          return own.right > box.right + 1 || own.bottom > box.bottom + 1 || p.scrollWidth > p.clientWidth + 1;
        });
        expect(isCut, `${name}, ${media}: ${await report.textContent()}`).toBe(false);
      }
      if (media === 'screen') await check(page, `reported-${name}`, isMobile, project.name);
      else await page.screenshot({ path: `test-results/screenshots/reported-${name}-print-${project.name}.png`, fullPage: true });
    }
  }
});
test('a label in a chart is marked, and the mark is explained', async ({ page, isMobile }, { project }) => {
  await withReports(page, (map) => map.connections.filter((c) => c.id!.startsWith('between-')).map((c) => ({ ...report('connection', c.id!, 'status', 'unknown'), source: 'demo-pull' })));
  await page.goto('/map');
  await settle(page);
  await expect(page.getByText('* A source disagrees with what this chart shows. Select the label to see what it reported.')).toBeVisible();
  await page.getByRole('button', { name: /, a source disagrees$/ }).first().click();
  await expect(page.getByRole('dialog').getByText(/^A source disagrees about \d connections? below\.$/)).toBeVisible();
  await expect(page.getByRole('dialog').getByText(/^demo-pull reported: Unknown/).first()).toBeVisible();
  await check(page, 'reported-line', isMobile, project.name);
});
test('a connection that may work or do more, as a source reports, stays in a chart that hides its kind', async ({ page, isMobile }, { project }) => {
  const reportsOf = (map: { connections: Pick<MapAnswer['connections'][number], 'id' | 'status' | 'accessLevel'>[] }) => (['disabled', 'sign-in'] as const).map((kind) => {
    const { id } = map.connections.find((c) => c.id!.startsWith('between-') && (kind === 'disabled' ? c.status === kind : c.accessLevel === kind && c.status !== 'disabled'))!;
    return { ...(kind === 'disabled' ? report('connection', id!, 'status', 'enabled') : report('connection', id!, 'accessLevel', 'admin')), source: 'demo-pull' };
  });
  await withReports(page, reportsOf);
  await page.goto('/map');
  await settle(page);
  await expect(page.getByText(/ sign-in-only connections? hidden\. 1 is still shown, because a source disagrees$/)).toBeVisible();
  await page.getByRole('checkbox', { name: 'Show disabled connections' }).click();
  await expect(page.getByText(/ disabled connections? hidden\. 1 is still shown, because a source disagrees$/)).toBeVisible();
  await check(page, 'reported-switches', isMobile, project.name);

  await page.route('**/api/export/flowchart', async (route) => {
    const answer = await (await route.fetch()).json() as FlowchartAnswer;
    await route.fulfill({ json: { ...answer, reports: [...answer.reports, ...reportsOf(answer).map(({ entity: _, ...rest }) => rest)] } });
  });
  await page.goto('/print');
  await settle(page);
  await expect(page.getByText('A connection always prints if a source reports more access than sign-in only, or a status other than disabled.')).toBeVisible();
  for (const name of ['Sign-in-only connections', 'Disabled connections']) await page.getByRole('checkbox', { name, exact: true }).uncheck();
  await check(page, 'reported-print', isMobile, project.name);
  await page.emulateMedia({ media: 'print' });
  await page.screenshot({ path: `test-results/screenshots/reported-print-print-${project.name}.png`, fullPage: true });
});
test('the vendors show a level and a status that a source reported', async ({ page, isMobile }, { project }) => {
  await withReports(page, () => REPORTS);
  await page.goto('/');
  await settle(page);
  await page.getByRole('searchbox').fill('avery');
  await expect(page.getByText(/^1 of \d+ vendors match$/)).toBeVisible();
  await expect(page.getByText('A source reported: Full or admin').filter({ visible: true })).toBeVisible();
  await expect(page.getByText(`${SOURCE} reported: canceled by`).filter({ visible: true })).toBeVisible();
  await check(page, 'reported-vendors', isMobile, project.name);
});
