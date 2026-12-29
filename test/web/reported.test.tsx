import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import type { MapAnswer, SourceReport } from '../../src/shared/api.ts';
import { FACTS_OF } from '../fixture.ts';
import { PARENTCO, broken, connection, heading, json, mapAnswer, never, open, valueOf } from './open.tsx';
import { screenWidth } from './setup.ts';

// What a source reports that differs from the record has to stand wherever the recorded value stands,
// because someone in an incident reads a list or a chart and not each record.

afterEach(() => { screenWidth.wide = true; });

const AT = '2026-01-04T06:00:00.000Z';
const on = (entity: SourceReport['entity'], entityId: string) => (field: string, value: SourceReport['value'], source = 'demo-pull'): SourceReport => ({ entity, entityId, field, source, value, observedAt: AT });
const docs = on('connection', 'docs-reader');
const NAME = connection('docs-reader').name;
/** One of each field that a card shows, and how it reads there. */
const REPORTS: [report: SourceReport, label: string, field: string, value: string][] = [
  [docs('turnOff', 'Delete the app.'), 'How to turn it off', 'How to turn it off', 'Delete the app.'],
  [docs('accessLevel', 'write'), 'Access', 'Access level', 'Can change data'],
  [docs('status', 'disabled'), 'Status', 'Status', 'Disabled'],
  [docs('dataTypes', ['documents', 'photos']), 'Data', 'What data', 'documents, photos'],
];
const withReports = (reports: SourceReport[], change: (map: MapAnswer) => void = () => {}) => {
  const map = { ...structuredClone(mapAnswer()), reports };
  change(map);
  return { '/api/map': () => json(map), '/api/lookup': () => json({ ...PARENTCO, reports }) };
};
const card = async () => (await screen.findAllByRole('article')).find((article) => within(article).queryByRole('link', { name: NAME }))!;
const ask = async (page: ReturnType<typeof open>, q = 'parentco') => page.user.type(await screen.findByRole('searchbox'), `${q}{Enter}`);

describe('a card', () => {
  const PLACES: [name: string, path: string][] = [['the breach lookup', '/lookup'], ['the page of a vendor', '/vendors/parentco'], ['the page of a system', '/systems/docs']];
  test.each(PLACES)('in %s has each report beside what is recorded', async (_, path) => {
    const page = open(path, withReports(REPORTS.map(([report]) => report)));
    if (path === '/lookup') await ask(page);
    const found = await card();
    for (const [, label, , value] of REPORTS) expect(valueOf(label, found), label).toMatch(new RegExp(`.demo-pull reported: ${value.replace('.', '\\.')}, on 4 Jan 2026$`));
    expect(valueOf('Access', found), 'what is recorded comes first').toMatch(/^Can read data/);
    expect(within(found).queryByRole('button'), 'nothing to change here').toBeNull();
  });
  test.each(PLACES.slice(1))('on a phone in %s has them too, also for what the card leaves out', async (_, path) => {
    screenWidth.wide = false;
    open(path, withReports(REPORTS.map(([report]) => report)));
    const found = await card();
    for (const [{ field }, , , value] of REPORTS) expect(found.textContent, field).toMatch(new RegExp(`demo-pull reported for [^:]+: ${value.replace('.', '\\.')}, on 4 Jan 2026`));
  });
  test('says which way data moves, and between which ends, by name', async () => {
    open('/systems/docs', withReports([docs('flow', 'both'), docs('fromVendorId', 'parentco', 'other-pull'), docs('vendorId', 'parentco')]));
    const found = await card();
    expect(valueOf('Data moves', found)).toContain('demo-pull reported: Docs ↔ =1+1, both ways, on 4 Jan 2026');
    expect(valueOf('Data moves', found)).toContain('other-pull reported for From (vendor): ParentCo, on 4 Jan 2026');
    expect(valueOf('Vendor', found)).toContain('demo-pull reported: ParentCo, on 4 Jan 2026');
  });
  test('says nothing if the source agrees, and shows each source that does not', async () => {
    open('/systems/docs', withReports([docs('accessLevel', 'read'), docs('status', 'disabled', 'one'), docs('status', 'unknown', 'two')]));
    const found = await card();
    expect(valueOf('Access', found)).toBe('Can read data');
    expect(valueOf('Status', found)).toBe('Enabledone reported: Disabled, on 4 Jan 2026two reported: Unknown, on 4 Jan 2026');
  });
  test('compares with a record that was just saved, before the lists load again', async () => {
    const page = open('/connections/docs-reader', withReports([docs('accessLevel', 'write'), docs('status', 'enabled')]));
    await page.user.click(await screen.findByRole('button', { name: `Edit ${NAME}` }));
    const form = within(await screen.findByRole('form'));
    await page.user.selectOptions(form.getByLabelText(/^Access level/), 'write');
    await page.user.selectOptions(form.getByLabelText(/^Status/), 'disabled');
    await page.user.type(form.getByLabelText(/^Reason/), 'Checked');
    page.server.answers['/api/map'] = never;
    await page.user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('form')).toBeNull());
    await page.user.click(screen.getAllByRole('link', { name: 'Docs' })[0]!);
    const found = await card();
    expect(valueOf('Access', found), 'agrees now').toBe('Can change data');
    expect(valueOf('Status', found), 'no longer agrees').toBe('Disableddemo-pull reported: Enabled, on 4 Jan 2026');
  });
  test('an archived connection has its reports as well', async () => {
    const gone = { ...mapAnswer(1), connections: [{ ...connection('docs-reader'), archived: 1 as const }], reports: [docs('status', 'disabled')] };
    const page = open('/systems/docs', { ...withReports([], (map) => { map.connections = map.connections.filter((c) => c.id !== 'docs-reader'); }), '/api/archived': () => json(gone) });
    await heading('Docs');
    await page.user.click(screen.getByLabelText('Show archived'));
    await screen.findByRole('region', { name: '1 connection' });
    expect(valueOf('Status', await card())).toContain('demo-pull reported: Disabled');
  });
  test('the page says so if the map with the reports does not load', async () => {
    open('/systems/docs', { '/api/map': broken });
    expect(await screen.findByText("The map didn't load.")).toBeTruthy();
    expect(screen.queryByRole('article')).toBeNull();
  });
});

describe('the breach lookup', () => {
  test('has what a source reports about where to check', async () => {
    const parentco = on('vendor', 'parentco');
    const page = open('/lookup', withReports([parentco('securityContact', 'security@example.com'), parentco('statusPages', ['https://status.example.com/new']), parentco('supportContact', null)]));
    await ask(page);
    const block = await screen.findByRole('group', { name: 'Where to check' });
    for (const text of ['demo-pull reported: security@example.com, on 4 Jan 2026', 'demo-pull reported: https://status.example.com/new, on 4 Jan 2026']) expect(within(block).getByText(text), text).toBeTruthy();
    expect(within(block).queryByRole('link', { name: /status.example.com\/new/ }), 'a reported address is not a link').toBeNull();
    expect(within(block).queryByRole('button', { name: /Use this value/ })).toBeNull();
  });
});

describe('the chart', () => {
  const label = () => screen.findByRole('button', { name: /^Docs to =1\+1|=1\+1 to Docs/ });
  const TEXT = '* A source disagrees with what this chart shows. Select the label to see what it reported.';
  test('marks the label of a line, and its sheet has the reports', async () => {
    const page = open('/systems/docs', withReports([docs('accessLevel', 'admin')]));
    const button = await label();
    expect(button.querySelector('.sr-only')!.textContent).toMatch(/, a source disagrees$/);
    expect(button.querySelector('[aria-hidden]')!.textContent, 'seen, in front').toMatch(/^\* Can read data/);
    expect(screen.getByText(TEXT)).toBeTruthy();
    await page.user.click(button);
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).getByText('A source disagrees about 1 connection below.')).toBeTruthy();
    expect(valueOf('Highest access level', sheet), 'as recorded').toMatch(/^Can read dataIt can read/);
    expect(valueOf('Access', sheet)).toBe('Can read datademo-pull reported: Full or admin, on 4 Jan 2026');
  });
  test('has no mark and no explanation if the sources agree', async () => {
    open('/systems/docs', withReports([docs('accessLevel', 'read')]));
    expect((await label()).textContent).not.toMatch(/disagrees|\*/);
    expect(screen.queryByText(TEXT)).toBeNull();
  });
  const signInOnly = (map: MapAnswer) => { map.connections = map.connections.map((c) => (c.id === 'docs-reader' ? { ...c, accessLevel: 'sign-in' } : c)); };
  const twin = (change: object) => (map: MapAnswer) => { map.connections.push({ ...connection('docs-reader'), id: 'twin', name: 'Twin', accessLevel: 'sign-in', ...change }); };
  test('says how many of the hidden connections a source disagrees about', async () => {
    open('/systems/docs', withReports([docs('turnOff', 'Delete the app.')], signInOnly));
    expect(await screen.findByText('1 sign-in-only connection hidden (a source disagrees about 1)')).toBeTruthy();
  });
  test('shows a connection that a source reports with more access than sign-in only, as recorded and marked', async () => {
    open('/systems/docs', withReports([docs('accessLevel', 'read')], signInOnly));
    expect((await label()).querySelector('.sr-only')!.textContent).toMatch(/sign-in only, 1 connection, a source disagrees$/i);
    expect(screen.queryByLabelText('Show sign-in-only connections'), 'there is nothing that it could hide').toBeNull();
  });
  test('shows one that is recorded as disabled and reported as working, and says so beside the switch', async () => {
    const off = (map: MapAnswer) => { twin({ status: 'disabled', accessLevel: 'admin' })(map); map.connections = map.connections.map((c) => (c.id === 'docs-reader' ? { ...c, status: 'disabled' } : c)); };
    const page = open('/systems/docs', withReports([docs('status', 'enabled')], off));
    await label();
    await page.user.click(screen.getByLabelText('Show disabled connections'));
    expect(await screen.findByText('1 disabled connection hidden. 1 is still shown, because a source disagrees')).toBeTruthy();
    expect((await label()).querySelector('.sr-only')!.textContent).toMatch(/1 connection, disabled, 1 disabled one hidden, a source disagrees$/);
    await page.user.click(screen.getByLabelText('Show disabled connections'));
    expect(screen.queryByText(/still shown/), 'on').toBeNull();
  });
  test('the sheet of a line says it about those that are hidden', async () => {
    const page = open('/systems/docs', withReports([on('connection', 'twin')('turnOff', 'Delete the app.')], twin({})));
    await page.user.click(await label());
    expect(await screen.findByText('1 more connection on this line is hidden (a source disagrees about 1). It is enabled. The switches above the chart show it.')).toBeTruthy();
  });
});

describe('the vendors', () => {
  const row = async (name: string) => (await screen.findByRole('rowheader', { name })).closest('tr')!;
  const names = () => screen.getAllByRole('rowheader').map((cell) => cell.textContent);
  const read = on('connection', 'mail-read');
  test('a level that a source reports is named, and the filter finds the vendor by it', async () => {
    const page = open('/', withReports([read('accessLevel', 'admin')]));
    expect((await row('Level read')).textContent).toContain('Can read dataA source reported: Full or admin');
    await page.user.selectOptions(screen.getByLabelText('Access'), 'admin');
    expect(names()).toContain('Level read');
    await page.user.selectOptions(screen.getByLabelText('Access'), 'read');
    expect(names(), 'by what is recorded too').toContain('Level read');
  });
  test('the order goes by the higher of both, and a lower one does not move a vendor down', async () => {
    const page = open('/', withReports([read('accessLevel', 'admin'), on('connection', 'mail-admin')('accessLevel', 'sign-in')]));
    await row('Level read');
    await page.user.click(screen.getByRole('button', { name: /^Access/ }));
    const order = names();
    for (const name of ['Level read', 'Level admin']) expect(order.indexOf(name), name).toBeLessThan(order.indexOf('Level write'));
  });
  test('a status that a source reports for a contract is beside the recorded one, and the filter finds it', async () => {
    const page = open('/', withReports([on('vendor_use', 'example-org:parentco')('status', 'canceled')]));
    expect((await row('ParentCo')).textContent).toContain('Paiddemo-pull reported: Canceled');
    await page.user.selectOptions(screen.getByLabelText('Status'), 'canceled');
    expect(names()).toEqual(['ParentCo']);
  });
  test('on a phone the cards have both', async () => {
    screenWidth.wide = false;
    open('/', withReports([read('accessLevel', 'admin'), on('vendor_use', 'example-org:level-read')('status', 'canceled')]));
    const item = (await screen.findByRole('link', { name: 'Level read' })).closest('li')!;
    for (const text of ['A source reported: Full or admin', 'demo-pull reported: Canceled']) expect(within(item).getByText(text), text).toBeTruthy();
  });
});

test('the order of the connections goes by the higher of the recorded and the reported level', async () => {
  open('/vendors/parentco', withReports([docs('accessLevel', 'admin'), on('connection', 'awkward-desk')('accessLevel', 'sign-in')]));
  await card();
  const order = screen.getAllByRole('article').map((article) => within(article).getAllByRole('link')[0]!.textContent);
  expect(order.indexOf(NAME)).toBeLessThan(order.indexOf(connection('old-desk').name));
  expect(order.indexOf(connection('awkward-desk').name), 'a lower report').toBeLessThan(order.indexOf(connection('old-desk').name));
});
test('"Every connection is disabled" is not said if a source reports that one works', async () => {
  const change = (map: MapAnswer) => {
    map.vendors = map.vendors.map((v) => (v.id === 'level-read' ? { ...v, ...FACTS_OF.clients } : v));
    map.connections = map.connections.map((c) => (c.id === 'mail-read' ? { ...c, status: 'disabled' } : c));
  };
  const page = open('/vendors/level-read', withReports([], change));
  expect(await screen.findByText(/Every connection is disabled\.$/)).toBeTruthy();
  page.unmount();
  open('/vendors/level-read', withReports([on('connection', 'mail-read')('status', 'enabled')], change));
  expect(await screen.findByText(/^Marked as used only by clients, but connected/)).toBeTruthy();
  expect(screen.queryByText(/Every connection is disabled/)).toBeNull();
});
