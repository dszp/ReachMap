import { act, screen, within } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import type { LookupAnswer, MapAnswer } from '../../src/shared/api.ts';
import { PARENTCO, broken, connection, json, mapAnswer, never, open, valueOf } from './open.tsx';

type Connection = MapAnswer['connections'][number];
const link = (id: string, from: string, to: string, more: Partial<Connection> = {}): Connection =>
  ({ ...connection('docs-reader'), id, name: id, fromVendorId: null, toVendorId: null, fromSystemId: from, toSystemId: to, accessBy: 'from', ...more });
/** ParentCo owns Desk and Docs. `connections` are all that there are. */
const search = async (connections: Connection[], change: (map: MapAnswer) => void = () => {}, answers: Parameters<typeof open>[1] = {}, more: Partial<LookupAnswer['hits'][number]> = {}) => {
  const map = { ...structuredClone(mapAnswer()), connections, reports: [] };
  change(map);
  const isOwn = ({ fromSystemId, toSystemId, vendorId }: Connection) => [fromSystemId, toSystemId].some((id) => id === 'desk' || id === 'docs') || vendorId === 'parentco';
  const page = open('/lookup', { '/api/map': () => json(map), '/api/lookup': () => json({ hits: [{ ...PARENTCO.hits[0]!, connections: connections.filter(isOwn), ...more }], archived: [], reports: map.reports }), ...answers });
  await page.user.type(await screen.findByRole('searchbox'), 'parentco{Enter}');
  await screen.findByRole('region', { name: 'ParentCo' });
  return page;
};
const others = (map: MapAnswer) => { for (const id of ['vault', 'store']) map.systems.push({ ...map.systems[0]!, id, name: id === 'vault' ? 'Vault' : 'Store', vendorId: null }); };
const list = (name: string) => within(screen.getByRole('list', { name })).getAllByRole('listitem').map((item) => item.textContent);
const card = (name: string) => screen.getByRole('heading', { name }).closest('article')!;

describe('the parts, in order', () => {
  test('exposed data, the flowchart, what to turn off, next places, and where to check', async () => {
    await search([link('Sync', 'desk', 'mail', { accessLevel: 'admin' })]);
    expect((await screen.findAllByRole('heading', { level: 3 })).map((h) => h.textContent)).toEqual(['1. Treat this data as exposed', '2. See what it connects to', '3. Turn off its connections', 'Sync', '4. Check the possible next places', 'Where to check']);
  });
  test('with many connections, buttons lead to each part', async () => {
    const page = await search(['a', 'b', 'c', 'd'].map((id) => link(id, 'desk', 'mail')));
    const parts = within(await screen.findByRole('list', { name: 'Parts about ParentCo' }));
    await page.user.click(parts.getByRole('button', { name: /^3\. Turn off/ }));
    expect(document.activeElement!.textContent).toBe('3. Turn off its connections');
  });
  test('with other matches, the flowchart opens on request', async () => {
    const connections = [link('Sync', 'desk', 'mail')];
    const page = await search(connections, undefined, { '/api/lookup': () => json({ hits: [PARENTCO.hits[0]!, { ...PARENTCO.hits[0]!, title: 'Desk', end: { entity: 'system', id: 'desk', archived: 0 }, connections }], archived: [], reports: [] }) });
    expect(screen.queryByRole('list', { name: /^Flowchart/ })).toBeNull();
    await page.user.click(await screen.findByRole('button', { name: 'Show the flowchart of 1 connection for Desk' }));
    expect(screen.getByRole('list', { name: 'Flowchart of Desk' })).toBeTruthy();
  });
  test('without the map, says what is missing and keeps the connections and their steps', async () => {
    await search([link('Sync', 'desk', 'mail')], undefined, { '/api/map': broken });
    expect(await screen.findByText("Exposed data, the flowchart and the next places are missing here, because the map didn't load.")).toBeTruthy();
    expect(valueOf('How to turn it off', card('Sync'))).toBe('Remove the key.');
  });
  test('while the map loads, the connections are there already', async () => {
    await search([link('Sync', 'desk', 'mail')], undefined, { '/api/map': never });
    expect(screen.getByText('Loading the map…')).toBeTruthy();
    expect(card('Sync')).toBeTruthy();
  });
});

describe('exposed data', () => {
  test('is what it holds, what is sent to it, and what it can reach', async () => {
    await search([link('Read', 'desk', 'mail', { flow: 'reverse', dataTypes: ['messages'] })], (map) => { map.dataItems.push({ ...map.dataItems[0]!, id: 'm', systemId: 'mail', dataType: 'Mailboxes', about: 'us', counts: [] }); });
    expect(list('Data that it holds')).toEqual(['TicketsSensitivity: confidential. Whose data: our clients’. Held in Desk.', 'ContactsSensitivity: internal. Whose data: not confirmed. Held in Desk.']);
    expect(list('Data that is sent to it')).toEqual(['messagesFrom Mail.']);
    expect(list('Data that it can reach in other places')).toEqual(['MailboxesCan read itIn Mail. Sensitivity: confidential. Whose data: ours.']);
  });
  test.each([['unknown', 'Holds data: not confirmed'], ['no', 'Keeps no copy of data']] as const)('nothing recorded is not a no: %s', async (holdsData, words) => {
    await search([link('Read', 'desk', 'mail', { flow: 'unknown' })], (map) => { map.dataItems = []; for (const one of [...map.vendors, ...map.systems]) one.holdsData = holdsData; });
    expect(await screen.findAllByText(words)).not.toEqual([]);
    expect(document.body.textContent!.includes('Not confirmed: which data is in Mail.')).toBe(holdsData === 'unknown');
    expect(list('Data that is sent to it')[0]).toContain('Not confirmed: nobody has recorded that it moves this way.');
  });
  test('passwords have to be changed too', async () => {
    await search([], (map) => { map.dataItems[0]!.dataType = 'Passwords'; });
    expect(await screen.findByText('Change the passwords and keys too.')).toBeTruthy();
    expect(screen.getByText('No current connections are recorded.')).toBeTruthy();
  });
});

describe('the flowchart', () => {
  test('has every connection, disabled ones and sign-in only too, with its own systems', async () => {
    await search([
      link('a', 'desk', 'mail', { accessLevel: 'admin' }), link('b', 'mail', 'desk', { accessLevel: 'sign-in' }), link('c', 'docs', 'mail', { status: 'disabled', flow: 'both' }), link('d', 'desk', 'docs'), link('e', 'desk', 'mail', { accessBy: 'unknown', flow: 'unknown' }),
    ]);
    const chart = await screen.findByRole('list', { name: 'Flowchart of ParentCo' });
    const links = within(chart).getAllByRole('link').filter((a) => a.getAttribute('href')!.includes('connection='));
    expect(links.map((a) => a.textContent)).toEqual([
      'Can read dataDesk → DocsData: documents', 'Full or adminFrom DeskData: documents', 'Can read dataDirection unknown, with DeskData: documentsNobody has confirmed whether Desk or Mail has the access.',
      'Sign-in onlyTo DeskData: documentsMail signs people in with Desk.', 'Can read data· DisabledBoth ways with DocsData: documents',
    ]);
    expect(within(within(chart).getByRole('list', { name: 'Systems of ParentCo' })).getAllByRole('link').map((a) => a.textContent)).toEqual(['Desk', 'Docs']);
    expect(chart.querySelectorAll('[data-sign="line/off"]'), 'dashed').toHaveLength(1);
    expect(screen.getByText(/^5 current connections, /)).toBeTruthy();
  });
  test('a connection opens its details', async () => {
    const page = await search([link('Sync', 'desk', 'mail')]);
    await page.user.click(within(await screen.findByRole('list', { name: 'Flowchart of ParentCo' })).getByRole('link', { name: /From Desk/ }));
    expect(page.address()).toBe('/lookup?connection=Sync');
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });
  test('says where a source disagrees', async () => {
    await search([link('Sync', 'desk', 'mail')], (map) => { map.reports = [{ entity: 'connection', entityId: 'Sync', field: 'accessLevel', source: 'demo-pull', value: 'admin', observedAt: '2026-01-04T06:00:00.000Z' }]; });
    expect(await screen.findByText(/^\* A source disagrees/)).toBeTruthy();
    expect(document.querySelectorAll('.breach-chart [data-sign="mark/doubted"]')).toHaveLength(1);
  });
});

describe('turning off', () => {
  test('the rest of a card is closed, unless its status is not confirmed or a source disagrees', async () => {
    await search([link('Sync', 'desk', 'mail'), link('Maybe', 'desk', 'mail', { status: 'unknown' }), link('Told', 'desk', 'mail')], (map) => {
      map.reports = [{ entity: 'connection', entityId: 'Told', field: 'status', source: 'demo-pull', value: 'disabled', observedAt: '2026-01-04T06:00:00.000Z' }];
    });
    await screen.findByText('3. Turn off its connections');
    expect(['Sync', 'Maybe', 'Told'].map((name) => card(name).querySelector('details')!.open)).toEqual([false, true, true]);
  });
  test('the places that people sign in to with it are named at the next places', async () => {
    await search([link('Sync', 'mail', 'desk', { accessLevel: 'sign-in' })]);
    expect(await screen.findByText('People sign in to one place with ParentCo: Mail. Someone who controls ParentCo could sign in there as them.')).toBeTruthy();
  });
  const NEXT: [string, Partial<Connection>, string | RegExp][] = [
    ['it can change data', { accessLevel: 'admin' }, /^Possible, not provenVaultCan change data$/], ['nobody confirmed its rights', { accessLevel: 'unknown' }, /^Possible, not provenVault/],
    ['it can only read', { accessLevel: 'read' }, 'It can only read here. Treat what it can read as exposed.'], ['it is disabled', { accessLevel: 'admin', status: 'disabled' }, 'Disabled, so nothing should pass here. Check that it is off.'],
    ['it signs people in', { accessLevel: 'sign-in' }, 'The connection only signs people in. It gives no access to other data.'],
    ['people sign in with it', { accessLevel: 'sign-in', accessBy: 'to' }, 'People sign in to Mail with ParentCo. Someone who controls ParentCo could sign in there as them.'],
    ['the other end has the access', { accessLevel: 'admin', accessBy: 'to' }, 'Mail has this access, not ParentCo. Check what it received from ParentCo.'],
  ];
  test.each(NEXT)('says where it leads, or why nothing is listed: %s', async (_, more, expected) => {
    await search([link('Sync', 'desk', 'mail', more), link('Backup', 'mail', 'vault', { accessLevel: 'write' })], others);
    await screen.findByText('3. Turn off its connections');
    expect(valueOf('Next', card('Sync'))).toMatch(expected instanceof RegExp ? expected : new RegExp(`^${expected.replaceAll('.', '\\.')}$`));
  });
  test('nothing recorded further on is not said to be safe', async () => {
    await search([link('Sync', 'desk', 'mail', { accessLevel: 'admin' })]);
    await screen.findByText('3. Turn off its connections');
    expect(valueOf('Next', card('Sync'))).toBe('No next place is recorded. That does not mean that there is none.');
  });
  test('a mark counts, stays on the way back, and changes nothing on the server', async () => {
    const page = await search([link('Sync', 'desk', 'mail'), link('Old', 'desk', 'mail', { status: 'disabled' }), link('Copy', 'desk', 'mail', { turnOff: null })]);
    const progress = () => screen.getByRole('status', { name: 'Progress for ParentCo' }).textContent;
    expect(await screen.findByText('Steps are not recorded for 1 of 2 connections.')).toBeTruthy();
    expect(progress()).toBe('0 of 2 marked as turned off');
    expect(within(card('Old')).queryByRole('checkbox'), 'it is off already').toBeNull();
    await page.user.click(within(card('Sync')).getByRole('checkbox', { name: 'I turned it off : Sync' }));
    expect(progress()).toBe('1 of 2 marked as turned off');
    expect(page.server.requests.filter(({ method }) => method !== 'GET').map(({ path }) => path)).toEqual(['/api/lookup']);
    await page.user.click(screen.getByRole('link', { name: 'Systems' }));
    await screen.findByRole('heading', { level: 1, name: 'Systems' });
    act(() => page.history.back());
    expect((await screen.findByRole('checkbox', { name: /Sync/ }) as HTMLInputElement).checked).toBe(true);
  });
});

test('the next places are one step away, each once, with the way there', async () => {
  await search([
    link('Sync', 'desk', 'mail', { accessLevel: 'admin' }), link('Files', 'docs', 'store', { accessLevel: 'write' }), link('x', 'mail', 'vault', { accessLevel: 'read' }), link('y', 'store', 'vault', { accessLevel: 'user-write', accessBy: 'unknown' }), link('z', 'mail', 'store', { accessLevel: 'read' }),
    link('far', 'vault', 'docs', { accessLevel: 'read' }),
  ], others);
  await screen.findByText('4. Check the possible next places');
  expect(list('Possible next places')).toEqual(['VaultChanges as userThrough Mail and Store.', 'StoreCan read dataThrough Mail.ParentCo also reaches it directly.']);
});
