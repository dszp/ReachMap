import { NOT_ANSWERED } from '../fixture.ts';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { type Page, broken, flowchartAnswer, heading, json, never, open, redirected, refused, unreachable, workbookFile } from './open.tsx';

const exportsOf = (page: Page) => page.server.requests.filter(({ path }) => path.startsWith('/api/export'));
/** The files that the page gave to the browser. */
let saved: { name: string; text: Promise<string>; type: string }[];
let blobs: Map<string, Blob>;
beforeEach(() => {
  [saved, blobs] = [[], new Map()];
  let n = 0;
  vi.stubGlobal('URL', Object.assign(class extends URL {}, {
    createObjectURL: (blob: Blob) => { const url = `blob:${n++}`; blobs.set(url, blob); return url; }, revokeObjectURL: () => {},
  }));
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    const blob = blobs.get(this.href)!;
    saved.push({ name: this.download, text: blob.text(), type: blob.type });
  });
});

describe('the Export page', () => {
  const download = () => screen.getByRole('button', { name: 'Download Excel workbook' });
  const findings = () => screen.getByRole('checkbox', { name: /^Include findings/ }) as HTMLInputElement;

  test('is in the navigation, and exports nothing until someone asks', async () => {
    const page = open('/');
    await page.user.click(await screen.findByRole('link', { name: 'Export' }));
    await heading('Export');
    expect(screen.getByRole('link', { name: 'Print flowchart' }).getAttribute('href')).toBe('/print');
    expect(exportsOf(page)).toEqual([]);
  });
  test('downloads the workbook, without findings unless chosen, each time', async () => {
    const page = open('/export');
    await heading('Export');
    expect(findings().checked).toBe(false);
    await page.user.click(download());
    await screen.findByText('Downloaded reachmap-2026-01-02-1504.xlsx.');
    await page.user.click(findings());
    await page.user.click(download());
    await waitFor(() => expect(saved).toHaveLength(2));
    await waitFor(() => expect(findings().checked, 'off again').toBe(false));
    expect(exportsOf(page).map(({ body }) => body)).toEqual([{ findings: false, timeZone: 'America/New_York' }, { findings: true, timeZone: 'America/New_York' }]);
    expect(saved[0]!.name).toBe('reachmap-2026-01-02-1504.xlsx');
    expect(await saved[0]!.text).toBe('the workbook');
  });
  test('one press makes one export, and the button says that it is busy', async () => {
    const page = open('/export', { '/api/export': never });
    await heading('Export');
    await page.user.click(download());
    await screen.findByText('Making the workbook…');
    expect((download() as HTMLButtonElement).getAttribute('aria-disabled')).toBe('true');
    await page.user.click(download());
    expect(exportsOf(page)).toHaveLength(1);
  });
  test.each([['the server fails', broken, /didn't download/, /request-1/], ['nothing answers', unreachable, /didn't download/, /Check your network/], ['there is too much', () => json({ error: 'The map is too large to export.' }, 507), /didn't download/, /./]] as const)('says so if %s', async (_, answer, text, more) => {
    const page = open('/export', { '/api/export': answer });
    await heading('Export');
    await page.user.click(findings());
    await page.user.click(download());
    const problem = await screen.findByRole('group', { name: 'Problem' });
    expect(problem.textContent).toMatch(text);
    expect(problem.textContent).toMatch(more);
    expect(saved).toEqual([]);
    expect(findings().checked, 'for another try').toBe(true);
    page.server.answers = { '/api/export': workbookFile };
    await page.user.click(within(problem).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(exportsOf(page).at(-1)!.body).toMatchObject({ findings: true });
  });
  test('an ended sign-in is not saved as a file', async () => {
    const page = open('/export');
    await heading('Export');
    page.server.answers = { '*': redirected };
    await page.user.click(download());
    await screen.findByText(/Your sign-in ended/);
    expect(saved).toEqual([]);
  });
});

describe('the print page', () => {
  const images = () => screen.findAllByRole('img');
  const svgOf = (image: HTMLElement) => decodeURIComponent((image as HTMLImageElement).src.replace('data:image/svg+xml,', ''));
  const paper = () => document.querySelector<HTMLElement>('.paper')!;

  test('asks once, and has a chart and a table for the overview and each system', async () => {
    const page = open('/print');
    const all = await images();
    expect(exportsOf(page)).toEqual([{ method: 'POST', path: '/api/export/flowchart', body: {} }]);
    expect(all.map((image) => image.getAttribute('alt'))).toEqual(['Overview of systems, sheet 1 of 1', 'Connections of Desk, sheet 1 of 1', 'Connections of Docs, sheet 1 of 1', 'Connections of Mail, sheet 1 of 1']);
    for (const image of all) {
      expect(svgOf(image), image.getAttribute('alt')!).toContain('Made 2 Jan 2026, 15:04 EST by alex@example.com · Data collected 2 Jan 2026');
      expect(svgOf(image), image.getAttribute('alt')!).toContain('Password manager details (3 items)');
    }
  });
  test('the table has the connections of the chart, with all steps', async () => {
    const answer = flowchartAnswer();
    const steps = Array.from({ length: 40 }, (_, i) => `Step ${i}`).join('\n');
    answer.connections.find((c) => c.id === 'docs-reader')!.turnOff = steps;
    open('/print', { '/api/export/flowchart': () => json(answer) });
    await images();
    const table = within(paper()).getByRole('table', { name: 'Connections of Docs', hidden: true });
    const row = within(table).getByRole('row', { name: /^Docs to =1\+1/, hidden: true });
    expect(row.textContent).toContain(steps);
    expect(within(table).getAllByRole('columnheader', { hidden: true }).map((head) => head.textContent)).toEqual(['Connections of Docs, table Made 2 Jan 2026, 15:04 EST by alex@example.com · Data collected 2 Jan 2026', 'Connection', 'Organization', 'How data moves', 'Provided by', 'Access level', 'Status', 'How to turn it off']);
  });
  const tableOf = (name: string) => within(paper()).getByRole('table', { name, hidden: true });
  const cellsOf = (row: HTMLElement) => [...row.children].map((cell) => cell.textContent);
  test('the table tells the connections of two organizations apart', async () => {
    const answer = flowchartAnswer();
    const reader = answer.connections.find((c) => c.id === 'docs-reader')!;
    answer.connections.push({ ...reader, id: 'docs-reader-2', orgId: 'other-org', turnOff: 'Other steps' });
    open('/print', { '/api/export/flowchart': () => json(answer) });
    await images();
    const rows = within(tableOf('Connections of Docs')).getAllByRole('row', { name: /^Docs to =1\+1/, hidden: true });
    expect(rows.map((row) => [cellsOf(row)[1], cellsOf(row).at(-1)])).toEqual([['example-org', 'Remove the key.'], ['other-org', 'Other steps']]);
  });
  test('the table says what a source reported, at the value that it disagrees with', async () => {
    const answer = flowchartAnswer();
    Object.assign(answer.connections.find((c) => c.id === 'docs-reader')!, { status: 'disabled', accessLevel: 'read', flow: 'forward' });
    answer.systems.push({ id: 'old', name: 'Old System', ...NOT_ANSWERED, vendorId: null, archived: 1 });
    answer.reports = ([['accessLevel', 'write'], ['flow', 'both'], ['fromSystemId', 'old'], ['status', 'enabled'], ['toSystemId', null]] as const).map(([field, value]) => ({ entityId: 'docs-reader', field, value, source: 'demo-pull', observedAt: '2026-01-03T06:00:00Z' }));
    open('/print', { '/api/export/flowchart': () => json(answer) });
    const all = await images();
    const on = ', on 3 Jan 2026';
    expect(cellsOf(within(tableOf('Connections of Docs')).getByRole('row', { name: /^Docs to =1\+1/, hidden: true })).slice(2, 6)).toEqual([
      `Docs → =1+1* demo-pull reported: Docs ↔ =1+1, both ways${on}* demo-pull reported for From (system): Old System (archived)${on}* demo-pull reported for To (system): Not recorded${on}`,
      '=1+1Relationship not known yet', `Can read data* demo-pull reported: Can change data${on}`, `Disabled* demo-pull reported: Enabled${on}`,
    ]);
    expect(svgOf(all[2]!)).toContain('* Can read data');
  });
  test('says how many connections the switches hide, by which switch, also if that is all of them', async () => {
    const answer = flowchartAnswer();
    const reader = answer.connections.find((c) => c.id === 'docs-reader')!;
    const between = { ...reader, fromSystemId: null, fromVendorId: 'parentco', toSystemId: null, toVendorId: 'formula' };
    answer.connections.push({ ...between, id: 'x', status: 'disabled' }, { ...between, id: 'y', status: 'disabled' }, { ...between, id: 'z', accessLevel: 'sign-in' });
    const page = open('/print', { '/api/export/flowchart': () => json(answer) });
    await images();
    const section = (name: string) => within(paper()).getByRole('region', { name, hidden: true }).textContent!;
    expect(section('Connections between vendors')).not.toContain('Not in this table');
    await page.user.click(screen.getByRole('checkbox', { name: 'Disabled connections' }));
    const disabled = 'because “Disabled connections” was not chosen';
    await waitFor(() => expect(section('Connections between vendors')).toContain(`Not in this table: 2 disabled connections, ${disabled}.`));
    expect(tableOf('Connections of Desk').querySelector('thead')!.textContent, 'on each page').toContain(`Not in this table: 1 disabled connection, ${disabled}.`);
    await page.user.click(screen.getByRole('checkbox', { name: 'Sign-in-only connections' }));
    await waitFor(() => expect(section('Connections between vendors')).toContain(`Not in this table: 1 sign-in-only connection, because “Sign-in-only connections” was not chosen; 2 disabled connections, ${disabled}.`));
    expect(section('Connections between vendors')).toContain('Every connection here is hidden.');
    expect(section('Connections between vendors')).toContain('Left out: ');
    expect(section('Connections between vendors')).not.toMatch(/no connections/i);
  });
  test('an overview without connections between systems says where connections are', async () => {
    const answer = flowchartAnswer();
    answer.connections = answer.connections.filter((c) => c.fromSystemId === null || c.toSystemId === null);
    open('/print', { '/api/export/flowchart': () => json(answer) });
    await images();
    expect(within(paper()).getByRole('region', { name: 'Overview of systems', hidden: true }).textContent).toContain(`Not in this table: ${answer.connections.length} connections with a vendor at one or both ends, which the overview doesn’t draw.`);
  });
  test('the reader chooses the charts and the connections, and paper says what is left out', async () => {
    const answer = flowchartAnswer();
    answer.connections.find((c) => c.id === 'docs-reader')!.accessLevel = 'sign-in';
    const page = open('/print', { '/api/export/flowchart': () => json(answer) });
    await images();
    for (const name of ['Sign-in-only connections', 'Disabled connections', 'Overview of systems', 'Desk']) expect((screen.getByRole('checkbox', { name }) as HTMLInputElement).checked, name).toBe(true);
    await page.user.click(screen.getByRole('checkbox', { name: 'Overview of systems' }));
    await page.user.click(screen.getByRole('checkbox', { name: 'Sign-in-only connections' }));
    const all = await images();
    expect(all.map((image) => image.getAttribute('alt'))).toEqual(['Connections of Desk, sheet 1 of 1', 'Connections of Docs, sheet 1 of 1', 'Connections of Mail, sheet 1 of 1']);
    for (const image of all) expect(svgOf(image), image.getAttribute('alt')!).toContain('1 chart that was not chosen');
    expect(svgOf(all[1]!)).toContain('1 sign-in-only connection;');
    await page.user.click(screen.getByRole('button', { name: 'Choose none' }));
    expect(screen.queryAllByRole('img')).toEqual([]);
    expect(screen.getByRole('button', { name: 'Print or save as PDF' }).getAttribute('aria-disabled')).toBe('true');
    await page.user.click(screen.getByRole('button', { name: 'Choose all' }));
    expect(await images()).toHaveLength(4);
    expect(exportsOf(page), 'one export').toHaveLength(1);
  });
  test('prints, and downloads a sheet', async () => {
    const print = vi.fn();
    vi.stubGlobal('print', print);
    HTMLImageElement.prototype.decode = () => Promise.resolve();
    const page = open('/print');
    await images();
    await page.user.click(screen.getByRole('button', { name: 'Print or save as PDF' }));
    await waitFor(() => expect(print).toHaveBeenCalledOnce());
    await page.user.click(screen.getByRole('button', { name: 'Download SVG of Connections of Desk, sheet 1 of 1' }));
    expect(saved.map(({ name, type }) => [name, type])).toEqual([['reachmap-2026-01-02-1504-system-desk-1.svg', 'image/svg+xml']]);
    expect(await saved[0]!.text).toMatch(/^<svg xmlns/);
  });
  test('shows nothing of the map if the export fails, and asks again on request', async () => {
    const page = open('/print', { '/api/export/flowchart': broken });
    const problem = await screen.findByRole('group', { name: 'Problem' });
    expect(screen.queryByRole('button', { name: 'Print or save as PDF' })).toBeNull();
    page.server.answers = {};
    await page.user.click(within(problem).getByRole('button', { name: 'Try again' }));
    await images();
  });
  test('someone without access sees none of it', async () => {
    open('/print', { '*': refused });
    await screen.findByText(/have access/);
    expect(document.querySelector('.paper')).toBeNull();
  });
  test('says when the copy was made, so that an old page is not taken for a new one', async () => {
    open('/print');
    await images();
    await act(async () => {});
    expect(screen.getByText(/^This copy was made 2 Jan 2026, 15:04 EST\./)).toBeTruthy();
  });
});
