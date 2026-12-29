import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import type { ChangeRequest, LookupAnswer, MapAnswer } from '../../src/shared/api.ts';
import { type Answer, NO_CONTACTS, type Page, PARENTCO, broken, connection, flowchartAnswer, heading, json, mapAnswer, never, open, valueOf } from './open.tsx';
import { GROUPS, GROUP_LABELS, type Group, MARKED_LABELS, type Ties } from '../../src/shared/relationship.ts';
import { FACTS_OF, NOT_ANSWERED } from '../fixture.ts';
import { screenWidth } from './setup.ts';

// What a vendor is to us: three answers, each with its evidence, and the group that they make.

type Vendor = MapAnswer['vendors'][number];
const ONLY = 'Only clients use this vendor.';
/** What the notice says about one of the ten, which all have a contract. */
const MISMATCH = 'Marked as used only by clients, but connected to our systems, and we have a contract with it.';
/** The same about parentco, whose system holds data. */
const PARENT = 'Marked as used only by clients, but connected to our systems, provides one or more of our systems, and we have a contract and data with it.';
const UNKNOWN = "Marked as used only by clients. This can't be checked without the archived records.";
const NOTHING: Ties = { connections: 'no', hasSystem: false, hasContract: false, hasData: false, isDisputed: false, isComplete: true };
const DISPUTED = 'Marked as used only by clients, but a source reports otherwise.';
/** What a source reports about a vendor, for the map or the lookup. */
const report = (entityId: string, value = 'yes', field = 'internal') => ({ entity: 'vendor' as const, entityId, field, source: 'demo-pull', value, observedAt: '2026-01-03T06:00:00Z' });
const EVERYTHING = 'This search ignores “Show”.';
const UNSEARCHED = 'Archived vendors are not searched. Select “Show archived” to include them.';
const vendor = (id: string, group: Group, archived: 0 | 1 = 0): Vendor => ({ id, name: `${id} Example`, category: 'Backup', ...NO_CONTACTS, ...FACTS_OF[group], version: 1, archived });
/** The ten vendors, of which nothing is known unless `marks` says so, and three more. */
const map = (marks: Record<string, Group> = {}, more: Vendor[] = [vendor('one', 'clients'), vendor('two', 'clients'), vendor('shared', 'both')]): MapAnswer => {
  const all = structuredClone(mapAnswer());
  return { ...all, vendors: [...all.vendors.map((v) => ({ ...v, ...FACTS_OF[marks[v.id!] ?? 'unknown'] })), ...more] };
};
const withMap = (answer: MapAnswer): Record<string, Answer> => ({ '/api/map': () => json(answer) });
const names = () => screen.getAllByRole('row').slice(1).map((row) => within(row).getByRole('link').textContent);
const show = () => screen.getByLabelText<HTMLSelectElement>('Show');
const search = async (text: string) => fireEvent.change(await screen.findByRole('searchbox'), { target: { value: text } });

describe('the vendor list', () => {
  test('starts with ours and those not known yet, and says how many it leaves out', async () => {
    const { address } = open('/', withMap(map()));
    await screen.findByText('11 vendors');
    expect([...show().options].map((o) => o.textContent)).toEqual(['Ours or unknown', 'Used by clients', 'All vendors']);
    expect(show().selectedOptions[0]!.textContent).toBe('Ours or unknown');
    expect(names()).toContain('shared Example');
    expect(names()).not.toContain('one Example');
    expect(screen.getByText('2 vendors marked as clients only or not in use are not shown.')).toBeTruthy();
    expect(address()).toBe('/');
  });
  test('says nothing about others when it leaves none out', async () => {
    open('/');
    await screen.findByText('10 vendors');
    expect(screen.queryByText(/not shown|ignores/)).toBeNull();
  });
  test('shows the vendors of clients, or all, and keeps the choice in the address', async () => {
    const { user, address, history } = open('/', withMap(map()));
    await screen.findByText('11 vendors');
    await user.selectOptions(show(), 'Used by clients');
    expect(await screen.findByText('3 vendors')).toBeTruthy();
    expect(names()).toEqual(['shared Example', 'one Example', 'two Example']);
    expect(screen.getByText('10 vendors not marked as used by clients are not shown.')).toBeTruthy();
    expect(address()).toBe('/?show=clients');
    await user.selectOptions(show(), 'All vendors');
    expect(await screen.findByText('13 vendors')).toBeTruthy();
    expect(screen.queryByText(/not shown/)).toBeNull();
    expect(address()).toBe('/?show=all');
    await user.click(screen.getByRole('link', { name: 'one Example' }));
    await heading('one Example');
    act(() => history.back());
    expect(await screen.findByText('13 vendors'), 'on the way back').toBeTruthy();
    await user.selectOptions(show(), 'Ours or unknown');
    expect(await screen.findByText('11 vendors')).toBeTruthy();
    expect(address(), 'the usual choice is not in the address').toBe('/');
  });
  test.each([['/?show=clients', '3 vendors'], ['/?show=all', '13 vendors'], ['/?show=nonsense', '11 vendors'], ['/?show=1', '11 vendors']])('opens at %s', async (address, count) => {
    open(address, withMap(map()));
    expect(await screen.findByText(count)).toBeTruthy();
  });
  test.each(['/', '/?show=clients'])('a search covers all vendors, whatever the choice, and says so: %s', async (start) => {
    const { address } = open(start, withMap(map()));
    await search('one');
    expect(await screen.findByText('1 of 13 vendors match'), 'a vendor that only clients use').toBeTruthy();
    expect(names()).toEqual(['one Example']);
    expect(screen.getByText(`${EVERYTHING} ${UNSEARCHED}`)).toBeTruthy();
    expect(screen.queryByText(/not shown/)).toBeNull();
    await search('parentco');
    await waitFor(() => expect(names(), 'one of ours').toEqual(['ParentCo']));
    await search(' ');
    expect(await screen.findByText(start === '/' ? '11 vendors' : '3 vendors'), 'without a text').toBeTruthy();
    expect(screen.queryByText(/This search|not searched/)).toBeNull();
    expect(address(), 'the text is not in the address').toBe(start);
  });
  test('the other filters stay within the choice, and clearing them keeps it', async () => {
    const { user, address } = open('/?show=clients', withMap(map()));
    await screen.findByText('3 vendors');
    await user.selectOptions(screen.getByLabelText('Access'), 'Can read data');
    expect(await screen.findByText('0 of 3 vendors match')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('3 vendors')).toBeTruthy();
    expect(address()).toBe('/?show=clients');
  });
  test('has a column for it: what we use or sell first, what only clients use last, each part by name', async () => {
    const more = GROUPS.toReversed().flatMap((group) => [vendor(`b ${group}`, group), vendor(`a ${group}`, group)]);
    const { user } = open('/?show=all', withMap({ ...map({}, more), vendors: more }));
    await screen.findByText('12 vendors');
    const byRank = ['a both', 'a internal', 'a sold', 'b both', 'b internal', 'b sold', 'a unknown', 'b unknown', 'a unused', 'b unused', 'a clients', 'b clients'];
    expect(names()).toEqual(byRank.map((name) => `${name} Example`));
    expect(screen.getByRole('columnheader', { name: 'Relationship' }).getAttribute('aria-sort')).toBe('ascending');
    // Here the connections belong to vendors that aren't loaded, so nothing is certain about these.
    for (const group of GROUPS) expect(within(screen.getByRole('link', { name: `a ${group} Example` }).closest('tr')!).getByRole('cell', { name: MARKED_LABELS[group] }), group).toBeTruthy();
    await user.click(within(screen.getByRole('columnheader', { name: 'Relationship' })).getByRole('button'));
    expect(names().slice(0, 2)).toEqual(['a clients Example', 'b clients Example']);
    await user.click(within(screen.getByRole('columnheader', { name: 'Name' })).getByRole('button'));
    expect(names()[0], 'any other column still sorts').toBe('a both Example');
    expect(names()[1]).toBe('a clients Example');
  });
  test.each(GROUPS)('can be filtered by it, whatever "Show" says: %s', async (group) => {
    const { user, address } = open('/', withMap(map({}, GROUPS.map((one) => vendor(one, one)))));
    await screen.findByText(/^\d+ vendors$/);
    const filter = screen.getByLabelText<HTMLSelectElement>('Relationship');
    expect([...filter.options].map((o) => o.textContent)).toEqual(['All', ...Object.values(GROUP_LABELS)]);
    await user.selectOptions(filter, GROUP_LABELS[group]);
    expect(await screen.findByText(`${group === 'unknown' ? 11 : 1} of 16 vendors match`)).toBeTruthy();
    expect(names()).toContain(`${group} Example`);
    expect(screen.getByText('The filter “Relationship” ignores “Show”.')).toBeTruthy();
    expect(address()).toBe('/');
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('2 vendors marked as clients only or not in use are not shown.')).toBeTruthy();
  });
  test.each(['clients', 'unused'] as const)('one that is marked as %s but has something with us stays among ours, and says so', async (group) => {
    open('/', withMap(map({ awkward: group }, [])));
    await screen.findByText('10 vendors');
    expect(screen.getByRole('link', { name: /^O'Brien/ }).closest('tr')!.textContent).toContain(group === 'clients' ? MISMATCH : 'Marked as not in use, but connected to our systems, and we have a contract with it. Remove what is left, or correct the mark.');
  });
  test('one that a source reports something else about stays among ours, and says what', async () => {
    const answer = map();
    answer.reports.push(report('one'), report('two', 'no'), report('two', 'no', 'clientsUse'));
    const page = open('/', withMap(answer));
    await screen.findByText('12 vendors');
    expect(names()).not.toContain('two Example');
    const row = () => screen.getByRole('link', { name: 'one Example' }).closest('tr, li')!.textContent;
    for (const text of [DISPUTED, 'Marked as clients only', 'demo-pull reported for We use it: Yes']) expect(row(), text).toContain(text);
    page.unmount();
    screenWidth.wide = false;
    open('/', withMap(answer));
    await screen.findByText('12 vendors');
    for (const text of [DISPUTED, 'Marked as clients only', 'demo-pull reported for We use it: Yes']) expect(row(), `on a phone: ${text}`).toContain(text);
  });
  test('says a relationship as a fact only if nothing contradicts it', async () => {
    open('/?show=all', withMap(map({ awkward: 'clients' })));
    await screen.findByText('13 vendors');
    const cell = (name: string | RegExp) => within(screen.getByRole('link', { name }).closest('tr')!).getAllByRole('cell').map((one) => one.textContent);
    expect(cell(/^O'Brien/)).toContain('Marked as clients only');
    expect(cell('one Example')).toContain('Clients only');
  });
  test('one that is not in use and has nothing with us is left out', async () => {
    open('/', withMap(map({}, [vendor('one', 'unused')])));
    await screen.findByText('10 vendors');
    expect(screen.getByText('1 vendor marked as clients only or not in use is not shown.')).toBeTruthy();
  });
  test('one that is connected to our systems stays among ours, and is marked', async () => {
    open('/', withMap(map({ awkward: 'clients' })));
    await screen.findByText('11 vendors');
    expect(screen.getByRole('link', { name: /^O'Brien/ }).closest('tr')!.textContent).toContain(MISMATCH);
    expect(screen.getByText('2 vendors marked as clients only or not in use are not shown.')).toBeTruthy();
  });
  test('a disabled connection keeps it there, and an archived one does not', async () => {
    const answer = map({ awkward: 'clients' }, []);
    answer.connections = answer.connections.map((c) => (c.id === 'awkward-desk' ? { ...c, status: 'disabled' } : c));
    const page = open('/', withMap(answer));
    await screen.findByText('10 vendors');
    expect(screen.getByRole('link', { name: /^O'Brien/ }).closest('tr')!.textContent, 'without the part that only its page has room for').toMatch(/we have a contract with it\.(?!.*Every connection)/);
    page.unmount();
    answer.connections = answer.connections.filter((c) => c.id !== 'awkward-desk');
    answer.vendorUses = answer.vendorUses.filter((use) => use.vendorId !== 'awkward');
    open('/', { ...withMap(answer), '/api/archived': () => json({ ...mapAnswer(1), connections: [{ ...connection('awkward-desk'), archived: 1 }] }) });
    expect(await screen.findByText('9 vendors')).toBeTruthy();
    expect(screen.getByText('1 vendor marked as clients only or not in use is not shown.')).toBeTruthy();
  });
  const data = (more: Partial<MapAnswer['dataItems'][number]>) => ({ ...mapAnswer().dataItems[0]!, id: 'files', ...more });
  const shelf = { ...mapAnswer().systems[0]!, id: 'shelf', name: 'Shelf', vendorId: 'one' };
  const link = (more: object) => ({ ...connection('awkward-desk'), id: 'link', vendorId: 'awkward', fromVendorId: null, fromSystemId: null, toVendorId: null, toSystemId: null, ...more });
  test.each<[string, Partial<MapAnswer>, string]>([
    ['is at the start of a connection', { connections: [link({ fromVendorId: 'one', toSystemId: 'mail' })] }, 'connected to our systems.'],
    ['is at the end of a connection', { connections: [link({ fromSystemId: 'mail', toVendorId: 'one' })] }, 'connected to our systems.'],
    ['provides a connection', { connections: [link({ vendorId: 'one', fromVendorId: 'awkward', toSystemId: 'mail' })] }, 'connected to our systems.'],
    ['owns a system at an end', { systems: [shelf], connections: [link({ fromVendorId: 'awkward', toSystemId: 'shelf' })] }, 'connected to our systems, and provides one or more of our systems.'],
    ['provides a system', { systems: [shelf] }, 'provides one or more of our systems.'],
    ['has a contract with us', { vendorUses: [{ ...mapAnswer().vendorUses[0]!, id: 'example-org:one', vendorId: 'one' }] }, 'we have a contract with it.'],
    ['holds our data', { dataItems: [data({ vendorId: 'one', systemId: null })] }, 'we have data with it.'],
    ['holds our data in its system', { systems: [shelf], dataItems: [data({ vendorId: null, systemId: 'shelf' })] }, 'provides one or more of our systems, and we have data with it.'],
  ])('one that %s stays among ours, and its page says the same', async (_, more, text) => {
    const answer = map({}, [vendor('one', 'clients')]);
    for (const [list, records] of Object.entries(more)) (answer as unknown as Record<string, unknown[]>)[list]!.push(...records as unknown[]);
    const page = open('/', withMap(answer));
    await screen.findByText('11 vendors');
    expect(screen.getByRole('link', { name: 'one Example' }).closest('tr')!.textContent).toContain(`Marked as used only by clients, but ${text}`);
    page.unmount();
    open('/vendors/one', withMap(answer));
    expect(await screen.findByText(`Marked as used only by clients, but ${text}`)).toBeTruthy();
  });
  test.each<[string, 'connections' | 'dataItems', Answer]>([
    ['connections while they load', 'connections', never], ['connections if they fail', 'connections', broken], ['data while they load', 'dataItems', never], ['data if they fail', 'dataItems', broken],
  ])('while archived records are missing, no vendor is left out, and each says why it is there: %s', async (_, list, archived) => {
    // What it has goes through an archived system of its own, which only the archived records tell.
    const answer = map({}, [vendor('one', 'clients')]);
    if (list === 'connections') answer.connections.push(link({ fromVendorId: 'awkward', toSystemId: 'shelf' }));
    else answer.dataItems.push(data({ vendorId: null, systemId: 'shelf' }));
    const page = open('/', { ...withMap(answer), '/api/archived': archived });
    await screen.findByText('11 vendors');
    expect(screen.getByRole('link', { name: 'one Example' }).closest('tr')!.textContent).toContain(UNKNOWN);
    expect(screen.queryByText(/not shown/)).toBeNull();
    page.unmount();
    open('/', { ...withMap(answer), '/api/archived': () => json({ ...mapAnswer(1), systems: [{ ...shelf, archived: 1 }] }) });
    await screen.findByText(list === 'connections' ? /but connected to our systems\./ : /but we have data with it\./);
  });
  test('a search says that the other filters apply, and which records it leaves out', async () => {
    const { user } = open('/', withMap(map()));
    await screen.findByText('11 vendors');
    await user.selectOptions(screen.getByLabelText('Access'), 'Can read data');
    await search('level');
    expect(await screen.findByText(`${EVERYTHING} The other filters apply. ${UNSEARCHED}`)).toBeTruthy();
    await user.click(screen.getByRole('checkbox', { name: 'Show archived' }));
    expect(await screen.findByText(`${EVERYTHING} The other filters apply.`)).toBeTruthy();
    await search('zzz');
    expect(await screen.findByText(/^No vendor matches/)).toBeTruthy();
  });
  test('the hint about archived vendors is there once, also without vendors of clients', async () => {
    open('/');
    await search('parentco');
    expect(await screen.findByText(UNSEARCHED), 'something matches').toBeTruthy();
    await search('zzz');
    expect(await screen.findByText('No current vendor matches. Use a shorter word, clear the filters, or select “Show archived”.')).toBeTruthy();
    expect(screen.queryByText(UNSEARCHED), 'nothing matches').toBeNull();
  });
  test('an empty choice is not an empty list', async () => {
    open('/?show=clients');
    expect(await screen.findByText('0 vendors')).toBeTruthy();
    expect(screen.getByText('No current vendor is among these. Choose “All vendors” under “Show” to see the others.')).toBeTruthy();
    expect(screen.queryByText(/are recorded/)).toBeNull();
  });
  test('on a phone, a card says it too', async () => {
    screenWidth.wide = false;
    open('/?show=all', withMap(map()));
    await screen.findByText('13 vendors');
    expect(screen.getByRole('link', { name: 'one Example' }).closest('li')!.textContent).toContain(ONLY);
    expect(screen.getByRole('link', { name: 'ParentCo' }).closest('li')!.textContent).not.toMatch(/clients/);
    expect(screen.getByRole('link', { name: 'one Example' }).closest('li')!.textContent).toContain('Clients only');
  });
});

describe('the page of a vendor', () => {
  test.each(GROUPS)('says near the top what it is to us, and what each answer rests on: %s', async (group) => {
    const answer = map({ parentco: group });
    answer.vendors = answer.vendors.map((v) => (v.id === 'parentco' ? { ...v, soldEvidence: 'Not in the price list of 2026-01-02' } : v));
    open('/vendors/parentco', withMap(answer));
    await heading('ParentCo');
    expect(document.querySelector('p.text-lg')!.textContent).toBe(MARKED_LABELS[group]);
    const words = { yes: 'Yes', no: 'No', unknown: 'Unknown' };
    const { internal, soldToClients, clientsUse } = FACTS_OF[group];
    expect(['We use it', 'We sell it to clients', 'Clients use it'].map((label) => valueOf(label))).toEqual([
      `${words[internal]}Evidence: Not recorded`, `${words[soldToClients]}Evidence: Not in the price list of 2026-01-02`, `${words[clientsUse]}Evidence: Not recorded`,
    ]);
    expect(screen.queryByText(PARENT) !== null, 'the notice').toBe(group === 'clients');
    expect(screen.queryByText(/^Marked as not in use, but/) !== null, 'the notice about cleaning up').toBe(group === 'unused');
  });
  test('shows what a source reports about an answer, beside it', async () => {
    const answer = map();
    answer.reports.push({ entity: 'vendor', entityId: 'parentco', field: 'internal', source: 'demo-pull', value: 'yes', observedAt: '2026-01-03T06:00:00Z' });
    open('/vendors/parentco', { ...withMap(answer), '/api/record/vendor/parentco': () => json({ record: answer.vendors.find((v) => v.id === 'parentco'), observations: [{ id: 9, field: 'internal', source: 'demo-pull', value: 'yes', observedAt: '2026-01-03T06:00:00Z', actor: 'demo-pull', recordedAt: '2026-01-03T06:00:00Z' }] }) });
    await heading('ParentCo');
    await waitFor(() => expect(valueOf('We use it')).toMatch(/^Unknown.*demo-pull reported: Yes/));
  });
  test('history shows the earlier field in words', async () => {
    const change = { version: 2, action: 'edit', actor: 'alex@example.com', kind: 'person', reason: null, at: '2026-02-01T00:00:00Z', fields: [{ field: 'usedBy', old: 'us', new: 'clients' }] };
    open('/vendors/parentco', { '/api/history/vendor/parentco': () => json({ changes: [change] }) });
    await heading('ParentCo');
    expect((await screen.findByText('Used by (earlier)')).parentElement!.textContent).toMatch(/We use it.*Clients use it/);
  });
  test('one without connections says that only clients use it, and has no chart', async () => {
    open('/vendors/one', withMap(map()));
    await heading('one Example');
    expect(await screen.findByText(ONLY)).toBeTruthy();
    expect(screen.getByText('Clients only'), 'as a fact').toBeTruthy();
    expect(screen.queryByRole('region', { name: /chart/i })).toBeNull();
    expect(document.querySelector('.chart')).toBeNull();
  });
  test('gives no all-clear if a source reports otherwise', async () => {
    const answer = map();
    answer.reports.push(report('one'));
    open('/vendors/one', withMap(answer));
    expect(await screen.findByText(DISPUTED)).toBeTruthy();
    expect(screen.getByText('Marked as clients only')).toBeTruthy();
    expect(screen.queryByText(ONLY)).toBeNull();
  });
  test('says so if its only connections are disabled', async () => {
    const answer = map({ awkward: 'clients' });
    answer.connections = answer.connections.map((c) => ({ ...c, status: 'disabled' }));
    open('/vendors/awkward', withMap(answer));
    expect(await screen.findByText(`${MISMATCH} Every connection is disabled.`)).toBeTruthy();
  });
  test('a connection through a system of the vendor counts', async () => {
    const answer = map({ parentco: 'clients' });
    expect(answer.connections.some((c) => [c.vendorId, c.fromVendorId, c.toVendorId].includes('parentco')), 'only through its systems').toBe(false);
    open('/vendors/parentco', withMap(answer));
    expect(await screen.findByText(PARENT)).toBeTruthy();
  });
  test.each<[string, Answer]>([['load', never], ['have failed', broken]])('says the same as the list while the archived records %s', async (_, archived) => {
    const enough = map({}, [vendor('one', 'clients')]);
    const missing = structuredClone(enough);
    missing.dataItems.push({ ...missing.dataItems[0]!, id: 'files', systemId: 'gone' });
    for (const [answer, text] of [[enough, ONLY], [missing, UNKNOWN]] as const) {
      const list = open('/?show=all', { ...withMap(answer), '/api/archived': archived });
      expect((await screen.findByRole('link', { name: 'one Example' })).closest('tr')!.textContent, 'the list').toContain(text);
      list.unmount();
      const page = open('/vendors/one', { ...withMap(answer), '/api/archived': archived });
      expect(await screen.findByText(text), 'the page').toBeTruthy();
      page.unmount();
    }
  });
});

describe('the breach lookup', () => {
  const hit = (more: Partial<LookupAnswer['hits'][number]>) => ({ ...PARENTCO.hits[0]!, ...more });
  const look = async (answer: LookupAnswer) => {
    const page = open('/lookup', { '/api/lookup': () => json(answer) });
    await search('x');
    await page.user.click(screen.getByRole('button', { name: 'Search' }));
    return page;
  };
  const parent = (group: Group) => ({ ...PARENTCO.hits[0]!.vendor!, ...FACTS_OF[group] });
  test.each<[string, Partial<LookupAnswer['hits'][number]>, string]>([
    ['nothing connected', { vendor: vendor('one', 'clients'), connections: [], vendorTies: NOTHING }, ONLY],
    ['a contract', { vendor: vendor('one', 'clients'), connections: [], vendorTies: { ...NOTHING, hasContract: true } }, 'Marked as used only by clients, but we have a contract with it.'],
    ['connected', { vendor: parent('clients') }, PARENT],
    ['disabled', { vendor: parent('clients'), vendorTies: { ...NOTHING, connections: 'disabled', hasContract: true } }, `${MISMATCH} Every connection is disabled.`],
  ])('a hit says it: %s', async (_, more, notice) => {
    await look({ hits: [hit(more)], archived: [], reports: [] });
    expect(within(await screen.findByRole('region', { name: 'ParentCo' })).getByText(notice)).toBeTruthy();
  });
  test.each(GROUPS)('a hit says what the vendor is to us, and why: %s', async (group) => {
    await look({ hits: [hit({ vendor: parent(group) })], archived: [], reports: [] });
    const region = await screen.findByRole('region', { name: 'ParentCo' });
    const words = { yes: 'Yes', no: 'No', unknown: 'Unknown' };
    const { internal, soldToClients, clientsUse } = FACTS_OF[group];
    expect(region.textContent).toContain(`${MARKED_LABELS[group]}. We use it: ${words[internal]}. We sell it to clients: ${words[soldToClients]}. Clients use it: ${words[clientsUse]}.`);
  });
  test('a hit gives no all-clear if a source reports otherwise, and says what it reports', async () => {
    await look({ hits: [hit({ vendor: vendor('one', 'clients'), connections: [], vendorTies: { ...NOTHING, isDisputed: true } })], archived: [], reports: [report('one')] });
    const region = await screen.findByRole('region', { name: 'ParentCo' });
    for (const text of ['Marked as clients only. We use it: No.', DISPUTED, 'demo-pull reported for We use it: Yes, on 3 Jan 2026']) expect(region.textContent, text).toContain(text);
    expect(region.textContent).not.toContain(ONLY);
  });
  test('one of ours has no notice', async () => {
    await look({ hits: [hit({ vendor: parent('both') })], archived: [], reports: [] });
    await screen.findByRole('region', { name: 'ParentCo' });
    expect(screen.queryByText(/^Marked|^Only clients|not in use/)).toBeNull();
  });
  test('a system names its vendor, and an archived match says it too', async () => {
    await look({
      hits: [hit({ title: 'Desk', end: { entity: 'system', id: 'desk', archived: 0 }, connections: [], vendor: parent('clients') })],
      archived: [{ title: 'Old Example', end: { entity: 'vendor', id: 'old', archived: 1 }, archivedConnections: 0, vendor: vendor('old', 'clients', 1), vendorTies: NOTHING }],
      reports: [],
    });
    expect(within(await screen.findByRole('region', { name: 'Desk' })).getByText(`ParentCo: ${PARENT}`)).toBeTruthy();
    expect(within(screen.getByRole('region', { name: /archived match/ })).getByText(ONLY)).toBeTruthy();
  });
});

describe('the form', () => {
  const sent = (page: Page) => page.server.requests.filter((r) => r.path === '/api/changes').map((r) => (r.body as ChangeRequest).patch);
  const save = async (page: Page) => {
    fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: 'Checked' } });
    await page.user.click(screen.getByRole('button', { name: 'Save' }));
  };
  const field = (label: string) => screen.getByLabelText<HTMLSelectElement>(label);
  const QUESTIONS = ['We use it', 'We sell it to clients', 'Clients use it'];
  const EVIDENCE = ['Evidence that we use it', 'Evidence that we sell it', 'Evidence that clients use it'];
  test('nothing is known of a new vendor at first, an answer cannot be empty, and the help keeps client names out', async () => {
    const page = open('/');
    await page.user.click(await screen.findByRole('button', { name: 'Add a vendor' }));
    await screen.findByRole('form');
    for (const label of QUESTIONS) {
      expect([...field(label).options].map((o) => o.textContent), label).toEqual(['Yes', 'No', 'Unknown']);
      expect(field(label).value, label).toBe('unknown');
    }
    for (const label of EVIDENCE) expect(document.getElementById(field(label).getAttribute('aria-describedby')!)!.textContent, label).toBe('Say what shows the answer, and the date. Don’t enter the name of a client.');
    for (const label of ['Name (required)', 'Category (required)']) fireEvent.change(screen.getByLabelText(label), { target: { value: 'New' } });
    await page.user.selectOptions(field('Clients use it'), 'Yes');
    await save(page);
    await waitFor(() => expect(sent(page)).toEqual([{ name: 'New', category: 'New', internal: 'unknown', soldToClients: 'unknown', clientsUse: 'yes', ...NOT_ANSWERED, ifDown: 'unknown', topCall: 'points' }]));
  });
  test('an edit sends only what changed, and the page shows it at once', async () => {
    const page = open('/vendors/parentco');
    await heading('ParentCo');
    await page.user.click(screen.getByRole('button', { name: /^Edit.*ParentCo/ }));
    await screen.findByRole('form');
    await page.user.selectOptions(field('We use it'), 'Yes');
    fireEvent.change(field('Evidence that we use it'), { target: { value: 'On the invoice of 2026-01-02' } });
    page.server.answers['/api/map'] = never;
    await save(page);
    await waitFor(() => expect(valueOf('We use it')).toBe('YesEvidence: On the invoice of 2026-01-02'));
    expect(screen.getAllByText('Internal').length, 'the group').toBeGreaterThan(0);
    expect(sent(page)).toEqual([{ internal: 'yes', internalEvidence: 'On the invoice of 2026-01-02' }]);
  });
});

describe('a chart', () => {
  test('says in words what each vendor is to us, has what we use or sell first, and explains the edges', async () => {
    const answer = map({ awkward: 'clients', formula: 'sold' });
    open('/systems/desk', withMap(answer));
    const chart = await screen.findByRole('region', { name: /chart/i });
    const boxes = () => within(chart).getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent!).filter((name) => /, vendor, /.test(name));
    await waitFor(() => expect(boxes()).toEqual([expect.stringMatching(/^=1\+1, vendor, sold to clients/), expect.stringMatching(/^O'Brien .*, vendor, marked as clients only/)]));
    expect(within(chart).getByText('Marked as clients only')).toBeTruthy();
    fireEvent.click(within(chart).getByRole('button', { name: /^O'Brien .*, vendor, / }));
    expect((await screen.findByRole('dialog')).textContent, 'the details say it like the box').toContain('Marked as clients only. We use it: No.');
  });
});

describe('the print page', () => {
  test('has the group beside each vendor of a table, and the three answers once below it', async () => {
    const answer = flowchartAnswer();
    answer.vendors = answer.vendors.map((v) => (v.id === 'formula' ? { ...v, ...FACTS_OF.sold } : v.id === 'awkward' ? { ...v, ...FACTS_OF.clients } : v));
    open('/print', { '/api/export/flowchart': () => json(answer) });
    const table = await screen.findByRole('table', { name: 'Vendors in Connections of Desk', hidden: true });
    expect([...table.querySelectorAll('tr')].slice(1).map((row) => [...row.children].map((cell) => cell.textContent))).toEqual([
      ['Vendor', 'Relationship', 'We use it', 'We sell it to clients', 'Clients use it'],
      ['=1+1', 'Sold to clients', 'No', 'Yes', 'Yes'], [`O'Brien "A" <b>|x]`, 'Marked as clients only', 'No', 'No', 'Yes'],
    ]);
    expect([...document.querySelectorAll('td')].map((cell) => cell.textContent)).toContain('=1+1Sold to clients');
  });
});
