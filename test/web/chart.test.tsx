import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import type { MapAnswer } from '../../src/shared/api.ts';
import { manyEnds } from '../fixture.ts';
import { type Page, connection, heading, json, mapAnswer, open, returnToTab, valueOf } from './open.tsx';
import { screenWidth } from './setup.ts';

type Connection = MapAnswer['connections'][number];
type System = MapAnswer['systems'][number];
const chart = () => screen.findByRole('group', { name: /^Chart of/ });
const nameOf = (button: Element) => button.querySelector('.sr-only')!.textContent!;
/** What the chart offers to select, in the order of the Tab key, without what a box says of its data and access. */
const names = async () => within(await chart()).getAllByRole('button').map((button) => nameOf(button).replace(/(, (?:system|vendor.*?)), (?:connected|not connected|connections disabled).*?(, archived)?$/, '$1$2'));
/** What a field of the sheet says, without the meaning under it. */
const fieldOf = (label: string, sheet: HTMLElement) => { const meaning = [...sheet.querySelectorAll('dt')].find((dt) => dt.textContent === label)!.nextElementSibling!.querySelector('p.text-muted-foreground')?.textContent ?? ''; return valueOf(label, sheet).replace(meaning, ''); };
const select = async (page: Page, name: string | RegExp) => {
  await page.user.click(within(await chart()).getByRole('button', { name }));
  return screen.findByRole('dialog');
};
const system = (id: string, name: string, archived: 0 | 1 = 0): System => ({ ...mapAnswer().systems[0]!, id, name, vendorId: null, archived });
const between = (id: string, from: string, to: string, more: Partial<Connection> = {}): Connection =>
  ({ ...connection('docs-reader'), id, name: id, fromVendorId: null, toVendorId: null, fromSystemId: from, toSystemId: to, ...more });
/** Two systems with three connections between them, besides the usual records. */
const linked = (more: Partial<MapAnswer> = {}): MapAnswer => {
  const map = mapAnswer();
  return {
    ...map, connections: [...map.connections,
      between('Sync', 'desk', 'docs', { accessLevel: 'admin', dataTypes: ['tickets'], turnOff: 'Stop the sync.', signIn: 'API key', lastUsed: '2025-12-31' }),
      between('Copy', 'desk', 'docs', { accessLevel: 'read', dataTypes: ['documents'], turnOff: null }),
      between('Export', 'docs', 'desk', { accessLevel: 'write', flow: 'reverse', turnOff: 'Stop the export.', status: 'disabled' }),
    ], ...more,
  };
};
const hub = (n: number, change: (i: number) => Partial<Connection> = () => ({})): MapAnswer => {
  const all = manyEnds(n);
  return { ...mapAnswer(), systems: all.system, vendors: all.vendor, vendorUses: [], dataItems: [], connections: all.connection.map((c, i) => ({ ...connection('docs-reader'), ...c, ...change(i) })) } as unknown as MapAnswer;
};
const withMap = (map: MapAnswer) => ({ '/api/map': () => json(map) });
const NONE = { systems: [], vendors: [], vendorUses: [], connections: [], dataItems: [], reports: [], collected: null };

describe('details', () => {
  test('selecting a box shows the data it holds', async () => {
    const page = open('/systems/desk');
    const sheet = await select(page, 'Desk, system, connected, holds 2 kinds of data, can access: not confirmed');
    expect(within(sheet).getByRole('heading', { name: 'Desk' })).toBeTruthy();
    const card = (name: string) => within(sheet).getByRole('heading', { name }).closest('li')!;
    expect(valueOf('Sensitivity', card('Tickets'))).toBe('Confidential');
    const counted = within(sheet).getByRole('list', { name: 'Counts of Tickets' });
    for (const text of ['1,200', '1,350', '2 Jan 2026', '3 Jan 2026', 'Counted by hand', 'demo-pull']) expect(counted.textContent, text).toContain(text);
    expect(valueOf('Count', card('Contacts'))).toBe('Not counted');
    expect(within(sheet).queryAllByRole('button').map((button) => button.textContent), 'nothing to change').toEqual(['Close']);
  });
  test('the box of a vendor has the data of its systems, and says where it is', async () => {
    const page = open('/vendors/parentco');
    const sheet = await select(page, /^ParentCo, vendor, .*holds 2 kinds of data/);
    const card = within(sheet).getByRole('heading', { name: 'Tickets' }).closest('li')!;
    expect(valueOf('Held in', card)).toBe('Desk');
    expect(screen.getByText('The box of ParentCo includes its systems: Desk, Docs.')).toBeTruthy();
  });
  test('selecting a line shows access level, data types, direction and turn-off steps for each connection', async () => {
    const page = open('/systems/desk', withMap(linked()));
    const sheet = await select(page, 'Desk to Docs, full or admin access, 3 connections, 1 disabled');
    const card = (name: string) => within(sheet).getByRole('heading', { name }).closest('article')!;
    expect(within(sheet).getAllByRole('article').map((article) => within(article).getByRole('heading').textContent), 'highest access first, then the disabled ones').toEqual(['Sync', 'Copy', 'Export']);
    for (const [name, label, value] of [
      ['Sync', 'Access', 'Full or admin'], ['Sync', 'Data', 'tickets'], ['Sync', 'Data moves', 'Desk → Docs'], ['Sync', 'How to turn it off', 'Stop the sync.'], ['Sync', 'Sign-in', 'API key'], ['Sync', 'Last used', '31 Dec 2025'],
      ['Export', 'Status', 'Disabled'], ['Export', 'Data moves', 'Desk → Docs'], ['Export', 'How to turn it off', 'Stop the export.'],
      ['Copy', 'Access', 'Can read data'], ['Copy', 'Data', 'documents'], ['Copy', 'How to turn it off', 'Not recorded'],
    ] as const) expect(valueOf(label, card(name)), `${name}: ${label}`).toContain(value);
  });
  test('a connection opens from there, and closing it leaves the line open', async () => {
    const page = open('/systems/desk', withMap(linked()));
    const sheet = await select(page, /^Desk to Docs/);
    await page.user.click(within(sheet).getByRole('link', { name: 'Sync' }));
    expect(await screen.findByRole('heading', { name: 'Sync', level: 2 })).toBeTruthy();
    await page.user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Sync', level: 2 })).toBeNull());
    expect(screen.getByRole('dialog', { name: 'Desk to Docs' })).toBeTruthy();
    expect(page.address()).toBe('/systems/desk?chart=system%3Adesk%7Csystem%3Adocs');
  });
  test('an address with a box opens its details, and closes to the page', async () => {
    const page = open('/systems/desk?chart=system%3Adesk');
    await screen.findByRole('dialog', { name: 'Desk' });
    await page.user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(page.address()).toBe('/systems/desk');
  });
  test('at an address with a connection and a box, the connection is on top, and the box stays when it closes', async () => {
    const page = open('/systems/desk?connection=awkward-desk&chart=system%3Adesk');
    await screen.findByRole('dialog', { name: /^O'Brien/ });
    await page.user.keyboard('{Escape}');
    expect(await screen.findByRole('dialog', { name: 'Desk' })).toBeTruthy();
    expect(page.address()).toBe('/systems/desk?chart=system%3Adesk');
    await page.user.keyboard('{Escape}');
    await waitFor(() => expect(page.address()).toBe('/systems/desk'));
  });
  test.each(['/systems/desk?chart=nothing', '/map?chart=nothing', '/systems/hub?chart=nothing'])('an old address with a box that is not there says so, and loses its ID: %s', async (address) => {
    const page = open(address, address.includes('hub') ? withMap({ ...hub(1), connections: [] }) : {});
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).getByRole('alert').textContent).toBe('This is no longer in the chart.');
    await waitFor(() => expect(page.address()).toBe(address.split('?')[0]));
    expect(screen.getByRole('alert'), 'still there').toBeTruthy();
    await page.user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(page.address()).toBe(address.split('?')[0]);
  });
  test('if a refresh takes the open line away, the sheet says so', async () => {
    const page = open('/systems/desk', withMap(linked()));
    await select(page, /^Desk to Docs/);
    page.server.answers['/api/map'] = () => json(mapAnswer());
    const now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now + 120_000);
    await act(async () => returnToTab());
    expect((await screen.findByRole('alert')).textContent).toBe('This is no longer in the chart.');
    await waitFor(() => expect(page.address()).toBe('/systems/desk'));
    await page.user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(await select(page, /^Desk, system/)).queryByRole('alert'), 'the next one opens as usual').toBeNull();
  });
  test('the sheet of a line says how many more connections the switches hide', async () => {
    const map = linked();
    map.connections.push(between('Portal', 'desk', 'docs', { accessLevel: 'sign-in' }));
    const page = open('/systems/desk', withMap(map));
    expect((await select(page, /^Desk to Docs/)).textContent).toContain('1 more connection on this line is hidden. It is enabled. The switches above the chart show it.');
    await page.user.keyboard('{Escape}');
    await page.user.click(screen.getByRole('checkbox', { name: 'Show disabled connections' }));
    expect((await select(page, /^Desk to Docs/)).textContent).toContain('2 more connections on this line are hidden: 1 enabled, 1 disabled. The switches above the chart show them.');
    await page.user.keyboard('{Escape}');
    for (const name of ['Show disabled connections', 'Show sign-in-only connections']) await page.user.click(screen.getByRole('checkbox', { name }));
    expect((await select(page, /^Desk to Docs/)).textContent).not.toContain('hidden');
  });
});

/** All that a chart says about its one line, each way it says it. */
type Said = { name: string; label: string[]; title: string; level: string; moves: string; heading: string; arrows: number; isDashed: boolean };
describe('a line whose connections differ', () => {
  const off = { status: 'disabled' } as const;
  const cases: [string, Connection[], Said][] = [
    ['a disabled one with more access, the other way', [between('Old', 'desk', 'docs', { accessLevel: 'admin', ...off }), between('New', 'docs', 'desk', { accessLevel: 'read' })], {
      name: 'Docs to Desk, can read data, 2 connections, 1 disabled', label: ['Can read data', '2 connections, 1 disabled', 'To Desk'], title: 'Docs to Desk', level: 'Can read data', moves: 'Docs to Desk', heading: '2 connections, 1 disabled', arrows: 1, isDashed: false,
    }],
    ['all disabled', [between('Old', 'desk', 'docs', { accessLevel: 'admin', ...off }), between('New', 'docs', 'desk', { accessLevel: 'read', ...off })], {
      name: 'Desk and Docs, both ways, full or admin access, 2 connections, all disabled', label: ['Full or admin', '2 connections, all disabled', 'Both ways with Desk'], title: 'Desk and Docs, both ways', level: 'Full or admin', moves: 'Desk and Docs, both ways', heading: '2 connections, all disabled', arrows: 2, isDashed: true,
    }],
    ['an unknown status', [between('Old', 'desk', 'docs', { accessLevel: 'admin', status: 'unknown' }), between('New', 'docs', 'desk', { accessLevel: 'read' })], {
      name: 'Desk and Docs, both ways, full or admin access, 2 connections', label: ['Full or admin', '2 connections', 'Both ways with Desk'], title: 'Desk and Docs, both ways', level: 'Full or admin', moves: 'Desk and Docs, both ways', heading: '2 connections', arrows: 2, isDashed: false,
    }],
    ['a known direction and an unknown one', [between('Old', 'desk', 'docs'), between('New', 'desk', 'docs', { flow: 'unknown' })], {
      name: 'Desk to Docs, some directions unknown, can read data, 2 connections', label: ['Can read data', '2 connections', 'Some directions unknown · From Desk'], title: 'Desk to Docs, some directions unknown', level: 'Can read data', moves: 'Desk to Docs, some directions unknown', heading: '2 connections', arrows: 1, isDashed: false,
    }],
    ['both ways and an unknown one', [between('Old', 'desk', 'docs', { flow: 'both' }), between('New', 'desk', 'docs', { flow: 'unknown' })], {
      name: 'Desk and Docs, both ways, some directions unknown, can read data, 2 connections', label: ['Can read data', '2 connections', 'Some directions unknown · Both ways with Desk'], title: 'Desk and Docs, both ways, some directions unknown', level: 'Can read data', moves: 'Desk and Docs, both ways, some directions unknown', heading: '2 connections', arrows: 2, isDashed: false,
    }],
    ['an unknown direction that is disabled', [between('Old', 'desk', 'docs'), between('New', 'desk', 'docs', { flow: 'unknown', ...off })], {
      name: 'Desk to Docs, can read data, 2 connections, 1 disabled', label: ['Can read data', '2 connections, 1 disabled', 'From Desk'], title: 'Desk to Docs', level: 'Can read data', moves: 'Desk to Docs', heading: '2 connections, 1 disabled', arrows: 1, isDashed: false,
    }],
  ];
  const openLine = async (connections: Connection[]) => {
    const page = open('/systems/desk', withMap({ ...mapAnswer(), connections }));
    const button = (await waitFor(async () => {
      const found = (await chart()).querySelector<HTMLElement>('button[data-chart*="|"]');
      expect(found).toBeTruthy();
      return found!;
    }));
    return { page, button };
  };
  test.each(cases)('%s', async (_, connections, said) => {
    const { page, button } = await openLine(connections);
    expect.soft(button.querySelector('.sr-only')!.textContent, 'accessible name').toBe(said.name);
    expect.soft([...button.querySelectorAll('[aria-hidden] > span')].map((span) => span.textContent), 'label').toEqual(said.label);
    const line = document.querySelector('.react-flow__edge')!;
    expect.soft(line.querySelectorAll('path[fill="var(--hue)"]'), 'arrows').toHaveLength(said.arrows);
    expect.soft(line.querySelector('[stroke-dasharray]') !== null, 'dashed').toBe(said.isDashed);
    await page.user.click(button);
    const sheet = await screen.findByRole('dialog');
    expect.soft(within(sheet).getByRole('heading', { level: 2, name: said.title }), 'title of the sheet').toBeTruthy();
    expect.soft(fieldOf('Highest access level', sheet), 'level in the sheet').toBe(said.level);
    expect.soft(fieldOf('Data moves', sheet), 'direction in the sheet').toBe(said.moves);
    expect.soft(within(sheet).getByRole('heading', { level: 2, name: said.heading }), 'count in the sheet').toBeTruthy();
  });
  test('a disabled connection keeps its own level in the sheet, and the switch for them changes nothing else', async () => {
    const { page, button } = await openLine(cases[0]![1]);
    await page.user.click(button);
    const sheet = await screen.findByRole('dialog');
    const old = within(sheet).getByRole('heading', { name: 'Old' }).closest('article')!;
    expect(valueOf('Access', old)).toBe('Full or admin');
    expect(valueOf('Status', old)).toBe('Disabled');
    expect(within(sheet).getByText('Disabled connections are left out of the access level and the direction above. Their data is included.')).toBeTruthy();
    await page.user.keyboard('{Escape}');
    await page.user.click(screen.getByRole('checkbox', { name: 'Show disabled connections' }));
    expect((await names())[1]).toBe('Docs to Desk, can read data, 1 connection, 1 disabled one hidden');
  });
});

describe('a line with one disabled connection and one for sign-in', () => {
  type Shown = { name: string; count: string[]; isDashed: boolean; color: string; level: string; heading: string; hidden: string | null } | null;
  const MORE = '1 more connection on this line is hidden.';
  const SHOW = 'The switches above the chart show it.';
  const both: Shown = { name: 'Docs to Desk, sign-in only, 2 connections, 1 disabled', count: ['2 connections, 1 disabled'], isDashed: false, color: 'sign-in', level: 'Sign-in only', heading: '2 connections, 1 disabled', hidden: null };
  const off = { name: 'Desk to Docs, full or admin access, 1 connection, disabled, 1 more hidden, not disabled', count: ['1 connection, disabled', '1 more hidden, not disabled'], isDashed: false, color: 'neutral', level: 'Full or admin', heading: '1 connection, disabled' };
  const signIn: Shown = { name: 'Docs to Desk, sign-in only, 1 connection, 1 disabled one hidden', count: ['1 connection', '1 disabled one hidden'], isDashed: false, color: 'sign-in', level: 'Sign-in only', heading: '1 connection', hidden: `${MORE} It is disabled. ${SHOW}` };
  const cases: [Connection['status'], boolean, boolean, Shown][] = [
    ['enabled', false, true, { ...off, hidden: `${MORE} It is enabled. ${SHOW}` }], ['enabled', true, true, both], ['enabled', true, false, signIn], ['enabled', false, false, null],
    ['unknown', false, true, { ...off, hidden: `${MORE} Its status is unknown. ${SHOW}` }], ['unknown', true, true, both], ['unknown', true, false, signIn], ['unknown', false, false, null],
    ['disabled', false, true, { ...off, name: 'Desk to Docs, full or admin access, 1 connection, disabled, 1 disabled one hidden', count: ['1 connection, disabled', '1 disabled one hidden'], isDashed: true, color: 'admin', level: 'Full or admin', hidden: `${MORE} It is disabled. ${SHOW}` }],
  ];
  test.each(cases)('status %s, sign-in only shown: %s, disabled shown: %s', async (status, showsSignIn, showsDisabled, said) => {
    const page = open('/systems/desk', withMap({ ...mapAnswer(), connections: [between('Old', 'desk', 'docs', { accessLevel: 'admin', status: 'disabled' }), between('Portal', 'docs', 'desk', { accessLevel: 'sign-in', status })] }));
    await chart();
    if (showsSignIn) await page.user.click(screen.getByRole('checkbox', { name: 'Show sign-in-only connections' }));
    if (!showsDisabled) await page.user.click(screen.getByRole('checkbox', { name: 'Show disabled connections' }));
    const button = (await chart()).querySelector<HTMLElement>('button[data-chart*="|"]');
    if (!said) {
      expect(button, 'no line').toBeNull();
      for (const text of ['1 sign-in-only connection hidden', '1 disabled connection hidden']) expect(screen.getByText(text), text).toBeTruthy();
      return;
    }
    expect.soft(button!.querySelector('.sr-only')!.textContent, 'accessible name').toBe(said.name);
    expect.soft([...button!.querySelectorAll('[aria-hidden] > span')].slice(1, -1).map((span) => span.textContent), 'label').toEqual(said.count);
    await waitFor(() => expect(document.querySelector('.react-flow__edge')).toBeTruthy());
    expect.soft(document.querySelector('.react-flow__edge [stroke-dasharray]') !== null, 'dashed').toBe(said.isDashed);
    expect.soft(document.querySelector('.react-flow__edge [data-level]')!.getAttribute('data-level'), 'color of the line').toBe(said.color);
    expect.soft(button!.getAttribute('data-level'), 'color of the edge of the label').toBe(said.color);
    await page.user.click(button!);
    const sheet = await screen.findByRole('dialog');
    expect.soft(fieldOf('Highest access level', sheet), 'level in the sheet').toBe(said.level);
    expect.soft([...sheet.querySelectorAll('dt')].some((dt) => dt.textContent === 'Line') ? valueOf('Line', sheet) : '', 'a line that is not solid is explained').toMatch(said.color === 'neutral' ? /^Gray line.*a hidden one works/ : said.isDashed ? /^Dashed line/ : /^$/);
    expect.soft(within(sheet).queryByRole('heading', { level: 2, name: said.heading }), 'count in the sheet').toBeTruthy();
    expect.soft(within(sheet).queryByText(/more connection/)?.textContent ?? null, 'the hidden one in the sheet').toBe(said.hidden);
  });
  test.each<[string, Connection['status'][], string]>([
    ['several, all disabled', ['disabled', 'disabled'], '2 disabled ones hidden'], ['several, none disabled', ['enabled', 'unknown'], '2 more hidden, not disabled'],
    ['one of each', ['disabled', 'enabled'], '1 disabled and 1 other hidden'], ['several of each', ['disabled', 'enabled', 'disabled', 'unknown'], '2 disabled and 2 others hidden'],
  ])('the label says the status of the hidden ones: %s', async (_, statuses, words) => {
    open('/systems/desk', withMap({ ...mapAnswer(), connections: [between('Read', 'desk', 'docs'), ...statuses.map((status, i) => between(`Portal ${i}`, 'desk', 'docs', { accessLevel: 'sign-in', status }))] }));
    expect((await names())[1]).toBe(`Desk to Docs, can read data, 1 connection, ${words}`);
  });
  test('the sheet counts hidden ones by status', async () => {
    const page = open('/systems/desk', withMap({ ...mapAnswer(), connections: [between('Read', 'desk', 'docs'), ...(['unknown', 'enabled', 'disabled', 'enabled'] as const).map((status, i) => between(`Portal ${i}`, 'desk', 'docs', { accessLevel: 'sign-in', status }))] }));
    expect((await names())[1]).toBe('Desk to Docs, can read data, 1 connection, 1 disabled and 3 others hidden');
    expect(within(await select(page, /^Desk to Docs/)).getByText('4 more connections on this line are hidden: 2 enabled, 1 with an unknown status, 1 disabled. The switches above the chart show them.')).toBeTruthy();
  });
});

test.each<[string, Connection['flow'][], string, string]>([
  ['unknown', ['unknown'], 'Within Desk, direction unknown', 'Direction unknown, with itself'],
  ['partly unknown', ['unknown', 'forward'], 'Within Desk, some directions unknown', 'Some directions unknown · With itself'],
  ['known', ['forward'], 'Within Desk', 'With itself'],
])('a system connected to itself says if the direction is %s', async (_, flows, route, short) => {
  const page = open('/systems/desk', withMap({ ...mapAnswer(), connections: flows.map((flow, i) => between(`Loop ${i}`, 'desk', 'desk', { flow })) }));
  const button = within(await chart()).getByRole('button', { name: /^Within Desk/ });
  expect.soft(button.querySelector('.sr-only')!.textContent, 'accessible name').toBe(`${route}, can read data, ${flows.length} connection${flows.length > 1 ? 's' : ''}`);
  expect.soft([...button.querySelectorAll('[aria-hidden] > span')].at(-1)!.textContent, 'label').toBe(short);
  await page.user.click(button);
  expect.soft(fieldOf('Data moves', await screen.findByRole('dialog')), 'sheet').toBe(route);
});

describe('the vendor that provides a connection', () => {
  const map = () => linked({ connections: [between('Sync', 'desk', 'docs', { vendorId: 'awkward' })] });
  const NAME = `O'Brien "A" <b>|x]`;
  test.each(['/systems/desk', '/map'])('is named in the list and in the sheet: %s', async (path) => {
    const page = open(path, withMap(map()));
    await chart();
    const list = screen.getByRole('region', { name: /^1 connection/ });
    expect(valueOf('Vendor', list), 'list').toBe(NAME);
    expect(valueOf('Vendor', (await select(page, /^Desk to Docs/)).querySelector('article')!), 'sheet').toBe(NAME);
  });
  test('is named in the short list of a phone', async () => {
    screenWidth.wide = false;
    open('/map', withMap(map()));
    await chart();
    expect(screen.getByRole('region', { name: /^1 connection/ }).textContent).toContain(`Vendor: ${NAME}`);
  });
  test('is named in the breach lookup', async () => {
    const page = open('/lookup', { '/api/lookup': () => json({ hits: [{ title: 'Desk', end: { entity: 'system', id: 'desk', archived: 0 }, archivedConnections: 0, matchingSystems: [], vendor: null, connections: map().connections }], archived: [], reports: [] }) });
    await page.user.type(await screen.findByRole('searchbox'), 'desk{Enter}');
    expect(valueOf('Vendor', (await screen.findByRole('heading', { name: 'Sync' })).closest('article')!)).toBe(NAME);
  });
  test('is not repeated if it is at an end', async () => {
    open('/systems/desk', withMap(mapAnswer()));
    await chart();
    const list = screen.getByRole('region', { name: /connections$/ });
    expect([...list.querySelectorAll('dt')].filter((dt) => dt.textContent === 'Vendor')).toEqual([]);
  });
  test('its chart says that such a connection is on two lines', async () => {
    open('/vendors/awkward', withMap(map()));
    await chart();
    expect(screen.getByText(`1 connection that ${NAME} provides between two others is on the lines to both ends.`)).toBeTruthy();
  });
  test('a chart without one says nothing of the kind', async () => {
    open('/vendors/parentco');
    await chart();
    expect(screen.queryByText(/to both ends\./)).toBeNull();
  });
});

describe('the keyboard', () => {
  test.each(['{Enter}', ' '])('"%s" selects, Escape closes, and the focus returns', async (key) => {
    const page = open('/systems/desk', withMap(linked()));
    const button = within(await chart()).getByRole('button', { name: /^Desk to Docs/ });
    button.focus();
    await page.user.keyboard(key);
    expect(await screen.findByRole('dialog', { name: 'Desk to Docs' })).toBeTruthy();
    await page.user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button));
  });
  test('the Tab key goes from the center to each line and its box', async () => {
    open('/systems/docs', withMap(linked()));
    expect(await names()).toEqual([
      'Docs, system', 'Desk to Docs, full or admin access, 3 connections, 1 disabled', 'Desk, system', 'Docs to =1+1, can read data, 1 connection, a source disagrees', '=1+1, vendor, relationship not known yet',
    ]);
  });
  test('a long chart can be skipped', async () => {
    const page = open('/systems/hub', withMap(hub(97)));
    expect(await names()).toHaveLength(1 + 2 * 97);
    await page.user.click(screen.getByRole('button', { name: 'Skip the chart' }));
    expect(document.activeElement?.textContent).toMatch(/^End of the chart\./);
    await page.user.tab();
    expect(document.activeElement?.closest('section')?.querySelector('h2')?.textContent).toBe('97 connections');
  });
});

describe('what is hidden or not drawn', () => {
  test('hidden links are counted', async () => {
    const page = open('/systems/hub', withMap(hub(30, (i) => (i < 12 ? { accessLevel: 'sign-in' } : i < 15 ? { status: 'disabled' } : {}))));
    expect(await names(), 'at first').toHaveLength(1 + 2 * 18);
    expect(screen.getByText('12 sign-in-only connections hidden')).toBeTruthy();
    expect(screen.queryByText(/disabled connections? hidden/), 'disabled ones are shown').toBeNull();
    await page.user.click(screen.getByRole('checkbox', { name: 'Show sign-in-only connections' }));
    expect(await names(), 'all').toHaveLength(1 + 2 * 30);
    expect(screen.queryByText(/hidden$/)).toBeNull();
    await page.user.click(screen.getByRole('checkbox', { name: 'Show disabled connections' }));
    expect(await names(), 'without the disabled ones').toHaveLength(1 + 2 * 27);
    expect(screen.getByText('3 disabled connections hidden')).toBeTruthy();
  });
  test('if every connection is hidden, the count is still there', async () => {
    open('/systems/hub', withMap(hub(1, () => ({ accessLevel: 'sign-in' }))));
    expect(await names()).toEqual(['Hub, system']);
    expect(screen.getByText('1 sign-in-only connection hidden')).toBeTruthy();
  });
  test('an end that is not loaded is a box with its ID', async () => {
    const page = open('/systems/desk', { ...withMap(linked({ systems: mapAnswer().systems.filter(({ id }) => id !== 'docs') })), '/api/archived': () => json(NONE) });
    const sheet = await select(page, 'docs, system');
    expect(within(sheet).getByText("The record of this system isn't loaded, so its ID is shown.")).toBeTruthy();
  });
  test('a connection without an end, and one with both ends the same, have a line', async () => {
    const map = linked();
    map.connections.push(between('lost', 'desk', 'desk', { toSystemId: null }), between('loop', 'desk', 'desk'));
    open('/systems/desk', withMap(map));
    const all = await names();
    expect(all).toContain('Desk to Not recorded, can read data, 1 connection');
    expect(all).toContain('Within Desk, can read data, 1 connection');
  });
  test('an archived system is drawn only for a connection that is current, and marked', async () => {
    const archived = { ...NONE, systems: [system('old', 'Old'), system('older', 'Older')].map((one) => ({ ...one, archived: 1 })) };
    const map = linked();
    map.connections.push(between('left', 'desk', 'old'));
    open('/map', { ...withMap(map), '/api/archived': () => json(archived) });
    await waitFor(async () => expect(await names()).toContain('Old, system, archived'));
    expect((await names()).filter((name) => name.startsWith('Older'))).toEqual([]);
  });
});

test('a connection with a vendor does not bring an archived system onto the map', async () => {
  const archived = { ...NONE, systems: [system('old', 'Old'), system('older', 'Older')].map((one) => ({ ...one, archived: 1 })) };
  const map = linked();
  map.connections.push(between('left', 'desk', 'old'), { ...between('vendor-left', 'desk', 'older'), fromSystemId: null, fromVendorId: 'awkward' });
  open('/map', { ...withMap(map), '/api/archived': () => json(archived) });
  await waitFor(async () => expect(await names()).toContain('Old, system, archived'));
  expect((await names()).filter((name) => name.startsWith('Older')), 'in the chart').toEqual([]);
  expect(screen.queryByRole('link', { name: /Older/ }), 'in the list of systems').toBeNull();
});

/** The names of the connections in the list, all pages of it. */
const listed = async (page: Page) => {
  const list = screen.getByRole('region', { name: /^\d+ connections?( between systems)?$/ });
  for (let more; (more = within(list).queryByRole('button', { name: /^Show/ })); ) await page.user.click(more);
  return within(list).getAllByRole('article').map((article) => within(article).getByRole('heading').textContent).sort();
};
/** The names of the connections behind every line. */
const drawn = async (page: Page) => {
  const found = new Set<string>();
  for (const name of (await names()).filter((one) => /\d connections?\b/.test(one))) {
    const sheet = await select(page, name);
    for (const article of within(sheet).getAllByRole('article')) found.add(within(article).getByRole('heading').textContent!);
    await page.user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }
  return [...found].sort();
};
describe('the list', () => {
  test.each(['/systems/desk', '/vendors/parentco', '/vendors/formula', '/systems/mail', '/map'])('the list below holds the same connections as the chart: %s', async (path) => {
    const page = open(path, withMap(linked()));
    await chart();
    const signIn = screen.queryByRole('checkbox', { name: 'Show sign-in-only connections' });
    if (signIn) await page.user.click(signIn);
    const all = await drawn(page);
    expect(all.length).toBeGreaterThan(1);
    expect(await listed(page)).toEqual(all);
  });
  test('the map counts what it leaves out because of a vendor', async () => {
    open('/map', withMap(linked()));
    expect(await names()).toEqual(['Desk, system', 'Desk to Docs, full or admin access, 3 connections, 1 disabled', 'Docs, system', 'Mail, system']);
    expect(screen.getByText(/^10 connections with a vendor at one or both ends are not on it\./)).toBeTruthy();
  });
  test('without a system the map still counts and lists what there is', async () => {
    const map = linked({ systems: [] });
    open('/map', { ...withMap(map), '/api/archived': () => json(NONE) });
    expect(await screen.findByText(/^10 connections with a vendor at one or both ends are not on it\./)).toBeTruthy();
    expect(await names(), 'the chart').toContain('desk, system');
    expect(screen.getByRole('region', { name: '3 connections between systems' })).toBeTruthy();
    expect(screen.getByText('No current systems are recorded.')).toBeTruthy();
  });
  test('without a system, connections with vendors are still counted', async () => {
    open('/map', withMap({ ...mapAnswer(), systems: [], connections: [connection('docs-reader')].map((c) => ({ ...c, fromSystemId: null, fromVendorId: 'awkward' })) }));
    expect(await screen.findByText(/^1 connection with a vendor at one or both ends is not on it\./)).toBeTruthy();
  });
  test('without connections there is no chart', async () => {
    open('/systems/desk', withMap({ ...mapAnswer(), connections: [] }));
    await heading('Desk');
    expect(screen.queryByRole('group', { name: /^Chart/ })).toBeNull();
  });
});

describe('while a form is open', () => {
  test('selecting something keeps the form and its text, and the chart stays as it is', async () => {
    const page = open('/systems/desk', withMap(linked()));
    await page.user.click(await screen.findByRole('button', { name: /^Edit Desk/ }));
    await page.user.type(await screen.findByRole('textbox', { name: /^Name/ }), ' typed');
    const before = await names();
    page.server.answers['/api/map'] = () => json(mapAnswer());
    const now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now + 120_000);
    await act(async () => returnToTab());
    await waitFor(() => expect(page.server.requests.filter((request) => request.path === '/api/map'), 'the map loads again').toHaveLength(2));
    const sheet = await select(page, /^Desk to Docs/);
    expect(within(sheet).getByRole('heading', { name: 'Sync' })).toBeTruthy();
    await page.user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((screen.getByRole('textbox', { name: /^Name/ }) as HTMLInputElement).value).toBe('Desk typed');
    expect(await names()).toEqual(before);
  });
});

test.each(['/systems/desk', '/vendors/parentco', '/map'])('%s: nothing sensitive and no finding is in a chart or its details, and nothing sensitive is asked for', async (path) => {
  const page = open(path, withMap(linked()));
  const contents = [(await chart()).outerHTML];
  for (const name of within(await chart()).getAllByRole('button').map(nameOf)) {
    contents.push((await select(page, name)).outerHTML, page.address());
    await page.user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }
  for (const marker of ['LOCATION-MARKER', 'FINDING-MARKER', 'TITLE-MARKER', 'REF-MARKER', '1password', '1Password']) {
    for (const content of contents) expect(content, marker).not.toContain(marker);
  }
  expect(page.server.requests.filter((request) => request.path === '/api/sensitive')).toEqual([]);
});
test('a phone gets the same boxes and lines', async () => {
  screenWidth.wide = false;
  open('/systems/desk', withMap(linked()));
  expect(await names()).toEqual([
    'Desk, system', 'Desk to Docs, full or admin access, 3 connections, 1 disabled', 'Docs, system',
    `Desk and O'Brien "A" <b>|x], both ways, full or admin access, 1 connection`, `O'Brien "A" <b>|x], vendor, relationship not known yet`, '=1+1 to Desk, can change data, 1 connection, disabled', '=1+1, vendor, relationship not known yet',
  ]);
});
test('the flowchart of the breach lookup opens no box, so its address keeps none', async () => {
  const page = open('/lookup?connection=awkward-desk&chart=system%3Adesk');
  await screen.findByRole('dialog');
  await page.user.keyboard('{Escape}');
  await waitFor(() => expect(page.address()).toBe('/lookup'));
});
