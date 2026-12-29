import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import type { ChangeRequest, LookupAnswer, MapAnswer } from '../../src/shared/api.ts';
import { describe as say } from '../../src/shared/format.ts';
import { BAD, GOOD, ITEM, PLAIN_HOST } from '../addresses.ts';
import { NOT_ANSWERED } from '../fixture.ts';
import { type Page, PARENTCO, connection, heading, json, mapAnswer, open, valueOf } from './open.tsx';

type Vendor = MapAnswer['vendors'][number];
const FULL = {
  website: 'https://parentco.example.com/', statusPages: ['https://status.example.com/', 'https://status.example.com/products/desk'], securityPage: 'https://parentco.example.com/security',
  securityContact: 'security@example.com, the security team', supportContact: '555-0100',
};
const vendor = (more: Partial<Vendor> = {}): Vendor => ({ ...mapAnswer().vendors.find((v) => v.id === 'parentco')!, ...more });
const withVendor = (more: Partial<Vendor>): Page['server']['answers'] => {
  const map = { ...mapAnswer(), reports: [] };
  return {
    '/api/map': () => json({ ...map, vendors: map.vendors.map((v) => (v.id === 'parentco' ? vendor(more) : v)) }),
    '/api/record/vendor/parentco': () => json({ record: vendor(more), observations: [] }),
  };
};
const hit = (more: Partial<LookupAnswer['hits'][number]> = {}) => ({ '/api/lookup': () => json({ hits: [{ ...PARENTCO.hits[0]!, vendor: vendor(FULL), ...more }], archived: [], reports: [] }) });
/** A region on the page of a vendor. In the lookup, a group in the region of each match. */
const block = (hit?: HTMLElement) => (hit ? within(hit).getByRole('group', { name: 'Where to check' }) : screen.getByRole('region', { name: 'Where to check' }));
const search = async (page: Page, text = 'parentco') => {
  fireEvent.change(await screen.findByRole('searchbox'), { target: { value: text } });
  await page.user.click(screen.getByRole('button', { name: 'Search' }));
};
const LABELS = ['Status pages', 'Security page', 'Security contact', 'Support contact'];
const isBefore = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

describe.each(['the vendor page', 'the breach lookup'])('where to check, on %s', (place) => {
  const show = async (more: Partial<Vendor>) => {
    if (place === 'the vendor page') {
      open('/vendors/parentco', withVendor(more));
      await heading('ParentCo');
      return block();
    }
    await search(open('/lookup', hit({ vendor: vendor(more) })));
    return block(await screen.findByRole('region', { name: 'ParentCo' }));
  };
  test('has every address as a link in a new tab, and the contacts as text', async () => {
    const found = await show(FULL);
    expect([...found.querySelectorAll('dt')].map((dt) => dt.textContent)).toEqual(LABELS);
    const links = within(found).getAllByRole('link');
    expect(links.map((a) => [a.textContent, a.getAttribute('href')]), 'full addresses').toEqual([...FULL.statusPages, FULL.securityPage].map((address) => [address, address]));
    for (const a of links) expect([a.getAttribute('target'), a.getAttribute('rel')], a.textContent!).toEqual(['_blank', 'noopener noreferrer']);
    expect(valueOf('Security contact', found)).toBe(FULL.securityContact);
    expect(valueOf('Support contact', found)).toBe(FULL.supportContact);
  });
  test('says "Not recorded" for each that is missing', async () => {
    const found = await show({});
    for (const label of LABELS) expect(valueOf(label, found), label).toBe('Not recorded');
  });
  test.each<[string, string, boolean]>([
    ['the address of a form', 'https://example.com/report-an-incident', true], ['an email address', 'security@example.com', false], ['a phone number', '+1 555 0100', false],
    ['an address with words beside it', 'Form: https://example.com/report', false], ['http', 'http://example.com/report', false], ['a script', 'javascript:alert(1)', false], ['mailto', 'mailto:security@example.com', false], ['a phone link', 'tel:5550100', false],
    ['sign-in details', 'https://alex:pw@example.com/', false], ['a share link', 'https://share.1password.com/s#example', false],
  ])('a contact is a link only if all of it is a safe address: %s', async (_, text, isLink) => {
    const found = await show({ securityContact: text });
    expect(valueOf('Security contact', found)).toBe(text);
    expect(within(found).queryAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(isLink ? [text] : []);
  });
  test('an address that is not safe is not a link', async () => {
    const found = await show({ statusPages: ['https://status.example.com/', 'javascript:alert(1)'], securityPage: 'https://alex:pw@example.com/' });
    expect(within(found).getAllByRole('link')).toHaveLength(1);
    expect(within(found).getAllByText('This address is not safe to open.')).toHaveLength(2);
  });
  test('comes after how to turn connections off', async () => {
    const found = await show(FULL);
    const connections = screen.getAllByRole('article');
    expect(connections.length).toBeGreaterThan(1);
    for (const [i, card] of connections.entries()) expect(isBefore(card, found), `connection ${i + 1}`).toBe(true);
  });
});

describe('the link on screen', () => {
  const show = async (statusPages: string[], use: { contractLink: string }) => {
    const answers = withVendor({ statusPages });
    const map = await (answers['/api/map']!(undefined) as Response).json() as MapAnswer;
    open('/vendors/parentco', { ...answers, '/api/map': () => json({ ...map, vendorUses: map.vendorUses.map((u) => (u.vendorId === 'parentco' ? { ...u, ...use } : u)) }) });
    await heading('ParentCo');
    return [...block().querySelectorAll('li')];
  };
  test('is there for each good address, with the address as its text', async () => {
    const items = await show(GOOD.map(([, address]) => address), { contractLink: GOOD[0]![1] });
    for (const [i, [name, address]] of GOOD.entries()) expect.soft([items[i]!.querySelector('a')?.getAttribute('href'), items[i]!.textContent], name).toEqual([address, address]);
  });
  test('is not there for a bad one', async () => {
    const items = await show(BAD.map(([, address]) => address), { contractLink: ITEM });
    for (const [i, [name]] of BAD.entries()) expect.soft([items[i]!.querySelector('a'), items[i]!.textContent], name).toEqual([null, 'This address is not safe to open.']);
    expect(valueOf('Contract link'), 'a stored item link').toBe('This address is not safe to open.');
  });
});

/** More connections than fit on a few screens. */
const many = (n: number) => Array.from({ length: n }, (_, i) => ({ ...connection('docs-reader'), id: `c-${i}`, name: `C ${i}` }));
const jump = (within_: HTMLElement) => within(within_).queryByRole('button', { name: /^Where to check/ });

describe('the way there past many connections', () => {
  test.each([[3, false], [4, true]])('in the lookup, with %i connections: %s', async (n, isThere) => {
    const page = open('/lookup', hit({ connections: many(n) }));
    await search(page);
    const region = await screen.findByRole('region', { name: 'ParentCo' });
    expect(jump(region) !== null).toBe(isThere);
    if (!isThere) return;
    expect(isBefore(jump(region)!, within(region).getAllByRole('article')[0]!), 'before the connections').toBe(true);
    expect(jump(region)!.className, 'not on paper').toContain('print:hidden');
    await page.user.click(jump(region)!);
    expect(document.activeElement).toBe(within(block(region)).getByRole('heading', { name: 'Where to check' }));
  });
  test.each([[3, false], [4, true]])('on the vendor page, with %i connections: %s', async (n, isThere) => {
    const map = mapAnswer();
    const page = open('/vendors/parentco', { '/api/map': () => json({ ...map, connections: many(n) }) });
    await heading('ParentCo');
    expect(jump(document.body) !== null).toBe(isThere);
    if (!isThere) return;
    expect(isBefore(jump(document.body)!, screen.getByRole('heading', { name: 'Chart' })), 'near the top').toBe(true);
    await page.user.click(jump(document.body)!);
    expect(document.activeElement).toBe(within(block()).getByRole('heading', { name: 'Where to check' }));
  });
});

describe('the vendor page', () => {
  test('has the website at the top', async () => {
    open('/vendors/parentco', withVendor(FULL));
    await heading('ParentCo');
    const link = screen.getByRole('link', { name: FULL.website });
    expect(valueOf('Website')).toBe(FULL.website);
    expect(isBefore(link, screen.getByRole('heading', { name: 'Chart' }))).toBe(true);
  });
  test('shows them for an archived vendor', async () => {
    const map = mapAnswer();
    open('/vendors/parentco', {
      '/api/map': () => json({ ...map, vendors: map.vendors.filter((v) => v.id !== 'parentco') }),
      '/api/archived': () => json({ ...mapAnswer(1), vendors: [vendor({ ...FULL, archived: 1 })] }),
    });
    await heading('ParentCo');
    expect(valueOf('Support contact', block())).toBe('555-0100');
  });
  test('shows what a source reported beside each, and can take over a list', async () => {
    const report = (field: string, value: unknown, id: number) => ({ id, field, value, source: 'demo-pull', observedAt: '2026-01-04T12:00:00.000Z', actor: 'demo-pull', recordedAt: '2026-01-04T12:00:00.000Z' });
    const observations = Object.entries(FULL).map(([field, value], i) => report(field, value, i + 1));
    const page = open('/vendors/parentco', { '/api/map': () => json({ ...mapAnswer(), reports: [] }), '/api/record/vendor/parentco': () => json({ record: vendor(), observations }) });
    await heading('ParentCo');
    const reported = await screen.findAllByText(/^demo-pull reported: /);
    expect(reported.map((p) => p.textContent)).toEqual([FULL.website, FULL.statusPages.join(', '), FULL.securityPage, FULL.securityContact, FULL.supportContact].map((text) => `demo-pull reported: ${text}, on 4 Jan 2026`));
    await page.user.click(within(block()).getAllByRole('button', { name: 'Use this value' })[0]!);
    expect(valueOf('Recorded now', block())).toBe('Not recorded');
    await page.user.click(within(block()).getByRole('button', { name: 'Replace' }));
    await waitFor(() => expect(page.server.requests.filter((r) => r.path === '/api/changes').map((r) => (r.body as ChangeRequest).patch)).toEqual([{ statusPages: FULL.statusPages }]));
  });
});

describe('a report of the same addresses', () => {
  const report = (field: string, value: unknown) => ({ id: 1, field, value, source: 'demo-pull', observedAt: '2026-01-04T12:00:00.000Z', actor: 'demo-pull', recordedAt: '2026-01-04T12:00:00.000Z' });
  test.each<[string, string, unknown, boolean]>([
    ['another order', 'statusPages', ['https://b.example.com/x', 'https://a.example.com/'], true], ['no final slash', 'statusPages', ['https://a.example.com', 'https://b.example.com/x'], true],
    ['one less', 'statusPages', ['https://a.example.com/'], false], ['one more', 'statusPages', ['https://a.example.com/', 'https://b.example.com/x', 'https://c.example.com/'], false], ['another page', 'statusPages', ['https://a.example.com/', 'https://b.example.com/X'], false],
    ['none', 'statusPages', [], false], ['one address without its final slash', 'website', 'https://parentco.example.com', true], ['another address', 'website', 'https://parentco.example.com/x', false],
  ])('%s', async (_, field, value, agrees) => {
    const record = vendor({ website: 'https://parentco.example.com/', statusPages: ['https://a.example.com/', 'https://b.example.com/x'] });
    open('/vendors/parentco', { ...withVendor(record), '/api/record/vendor/parentco': () => json({ record, observations: [report(field, value)] }) });
    expect((await screen.findByText(/^demo-pull reported/)).textContent).toMatch(agrees ? /^demo-pull reported the same/ : /^demo-pull reported: /);
    expect(screen.queryByRole('button', { name: 'Use this value' }) === null).toBe(agrees);
  });
});

describe('the breach lookup', () => {
  const system = (id: string, title: string) => ({ ...PARENTCO.hits[0]!, title, end: { entity: 'system' as const, id, archived: 0 as const }, connections: [connection('old-desk')], vendor: vendor(FULL) });
  test('shows the same vendor once, and later matches lead to it', async () => {
    const page = open('/lookup', { '/api/lookup': () => json({ hits: [system('desk', 'Desk'), system('docs', 'Docs'), { ...system('mail', 'Mail'), vendor: { ...vendor(FULL), id: 'other', name: 'Other' } }], archived: [], reports: [] }) });
    await search(page, 'd');
    const first = await screen.findByRole('region', { name: 'Desk' });
    const second = screen.getByRole('region', { name: 'Docs' });
    expect(screen.getAllByRole('group', { name: 'Where to check' }), 'one for each vendor').toHaveLength(2);
    expect(within(second).queryByRole('group', { name: 'Where to check' })).toBeNull();
    expect(second.textContent, 'also on paper').toContain('Where to check for ParentCo is under “Desk”.');
    await page.user.click(jump(second)!);
    expect(document.activeElement).toBe(within(block(first)).getByRole('heading', { name: 'Where to check' }));
  });
  test('shows them for an archived match without connections, once for each vendor', async () => {
    const gone = vendor({ ...FULL, id: 'gone', name: 'Gone Ltd', archived: 1 });
    await search(open('/lookup', { '/api/lookup': () => json({ hits: [], archived: [{ title: 'Gone Ltd', end: { entity: 'vendor', id: 'gone', archived: 1 }, archivedConnections: 2, vendor: gone }, { title: 'Shelf', end: { entity: 'system', id: 'shelf', archived: 1 }, archivedConnections: 0, vendor: gone }], reports: [] }) }), 'gone');
    const region = await screen.findByRole('region', { name: '2 archived matches without current connections' });
    expect(valueOf('Support contact', block(region))).toBe('555-0100');
    expect(region.textContent).toContain('Where to check for Gone LtdArchived is under “Gone Ltd”.');
  });
  test('names the vendor behind a system, once', async () => {
    const connections = ['awkward-desk', 'old-desk'].map(connection);
    await search(open('/lookup', hit({ title: 'Desk', end: { entity: 'system', id: 'desk', archived: 0 }, connections, vendor: vendor({ ...FULL, archived: 1 }) })), 'desk');
    const found = block(await screen.findByRole('region', { name: 'Desk' }));
    expect(valueOf('Vendor', found)).toBe('ParentCoArchived');
    expect(within(found).getByRole('link', { name: 'ParentCo' }).getAttribute('href')).toBe('/vendors/parentco');
    expect(screen.getAllByText('Support contact')).toHaveLength(1);
  });
  test('says when no vendor is recorded for a system', async () => {
    await search(open('/lookup', hit({ title: 'Mail', end: { entity: 'system', id: 'mail', archived: 0 }, vendor: null })), 'mail');
    expect(block(await screen.findByRole('region', { name: 'Mail' })).textContent).toBe('Where to checkNo vendor is recorded for this system.');
  });
  test('a vendor is not named again under its own name', async () => {
    await search(open('/lookup', hit()));
    expect(block(await screen.findByRole('region', { name: 'ParentCo' })).textContent).not.toContain('ParentCo');
  });
});

describe('the form', () => {
  const edit = async (more: Partial<Vendor> = {}) => {
    const page = open('/vendors/parentco', withVendor(more));
    await page.user.click(await screen.findByRole('button', { name: 'Edit ParentCo' }));
    return { page, form: within(await screen.findByRole('form')) };
  };
  const save = async (page: Page) => {
    fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: 'Checked' } });
    await page.user.click(screen.getByRole('button', { name: 'Save' }));
  };
  const patches = (page: Page) => page.server.requests.filter((r) => r.path === '/api/changes').map((r) => (r.body as ChangeRequest).patch);
  test('sets all five', async () => {
    const { page, form } = await edit();
    for (const address of FULL.statusPages) {
      await page.user.click(form.getByRole('button', { name: 'Add an entry to Status pages' }));
      const input = form.getAllByRole('textbox', { name: /^Status pages, entry/ }).at(-1)!;
      expect([input.getAttribute('inputmode'), input.getAttribute('spellcheck')], 'made for an address').toEqual(['url', 'false']);
      fireEvent.change(input, { target: { value: address } });
    }
    for (const [label, value] of [['Website', FULL.website], ['Security page', FULL.securityPage], ['Security contact', FULL.securityContact], ['Support contact', FULL.supportContact]]) fireEvent.change(form.getByLabelText(label!), { target: { value } });
    for (const label of ['Website', 'Security page']) expect(form.getByLabelText(label).getAttribute('inputmode'), label).toBe('url');
    await save(page);
    await waitFor(() => expect(patches(page)).toEqual([FULL]));
  });
  test('the number in the message is that of the entry on screen, also after a blank one', async () => {
    const { page, form } = await edit({ statusPages: ['https://a.example.com/', 'https://b.example.com/', 'https://c.example.com/'] });
    const inputs = () => form.getAllByRole<HTMLInputElement>('textbox', { name: /^Status pages, entry/ });
    fireEvent.change(inputs()[0]!, { target: { value: ' ' } });
    fireEvent.change(inputs()[2]!, { target: { value: 'http://c.example.com/' } });
    await save(page);
    const message = await form.findByText(/^Entry \d+: Enter a full address/);
    const n = Number(/\d+/.exec(message.textContent!)![0]);
    expect(form.getByLabelText<HTMLInputElement>(`Status pages, entry ${n}`).value).toBe('http://c.example.com/');
    expect(patches(page)).toEqual([]);
  });
  test('refuses an address that opens another site', async () => {
    const { page, form } = await edit();
    fireEvent.change(form.getByLabelText('Website'), { target: { value: 'https://status.example.com\u2044path.evil.example/' } });
    await save(page);
    expect(await form.findByText(PLAIN_HOST)).toBeTruthy();
    expect(patches(page)).toEqual([]);
  });
  test('a new vendor without a status page sends no list', async () => {
    const page = open('/');
    await page.user.click(await screen.findByRole('button', { name: 'Add a vendor' }));
    const form = within(await screen.findByRole('form'));
    for (const label of ['Name (required)', 'Category (required)']) fireEvent.change(form.getByLabelText(label), { target: { value: 'New' } });
    await save(page);
    await waitFor(() => expect(patches(page)).toEqual([{ name: 'New', category: 'New', internal: 'unknown', soldToClients: 'unknown', clientsUse: 'unknown', ...NOT_ANSWERED, ifDown: 'unknown', topCall: 'points' }]));
  });
});

test('no status page reads the same everywhere', () => expect([say('statusPages', []), say('statusPages', null), say('dataTypes', [])]).toEqual(['Not recorded', 'Not recorded', 'None']));
