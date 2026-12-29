import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { MapAnswer } from '../../src/shared/api.ts';
import { ACCESS_LABELS } from '../../src/shared/format.ts';
import { observations } from '../fixture.ts';
import { type Answer, NO_CONTACTS, PARENTCO, PERSON, broken, connection, heading, json, mapAnswer, never, open, redirected, refused, returnToTab, unreachable, valueOf } from './open.tsx';
import { screenWidth } from './setup.ts';

const AWKWARD = `O'Brien "A" <b>|x]`;
const COLLECTED = 'Data collected 2 Jan 2026';
const PAGES: [path: string, title: string | RegExp][] = [
  ['/', 'Vendors'], ['/systems', 'Systems'], ['/vendors/parentco', 'ParentCo'], ['/systems/desk', 'Desk'], ['/connections/docs-reader', 'Docs to =1+1'], ['/lookup', 'Breach lookup'],
];
/** What a card on a phone says under its name. */
const texts = (card: HTMLElement) => [...card.querySelectorAll('[data-slot=facts] > *')].map((e) => e.textContent);
/** Moves records from the map to the archived ones. */
const archive = (isOld: (record: { id: string }, kind: string) => boolean) => {
  const [current, old] = [structuredClone(mapAnswer()), structuredClone(mapAnswer(1))];
  for (const kind of ['vendors', 'vendorUses', 'systems', 'connections', 'dataItems'] as const) {
    const all = current[kind] as { id: string; archived: 0 | 1 }[];
    (old[kind] as object[]).push(...all.filter((r) => isOld(r, kind)).map((r) => ({ ...r, archived: 1 })));
    (current[kind] as object[]) = all.filter((r) => !isOld(r, kind));
  }
  return { current, old, answers: { '/api/map': () => json(current), '/api/archived': () => json(old) } };
};
const search = () => screen.findByRole('searchbox');
/** The names in the first column, in their order. */
const names = () => screen.getAllByRole('row').slice(1).map((row) => within(row).getByRole('rowheader').textContent);
/** What a search says when it is done. */
const result = () => waitFor(() => {
  const status = screen.getByRole('status', { name: 'Result' });
  if (!status.textContent || status.textContent.startsWith('Searching')) throw new Error('The search is not done.');
  return status;
});
const changed = (change: (map: MapAnswer) => void): MapAnswer => {
  const map = structuredClone(mapAnswer());
  change(map);
  return map;
};
const ask = async (page: ReturnType<typeof open>, q: string) => {
  await page.user.clear(await search());
  await page.user.type(await search(), `${q}{Enter}`);
};
/** Makes the data old enough to load again, then returns to the tab. */
const comeBack = async () => {
  const later = Date.now() + 120_000;
  vi.spyOn(Date, 'now').mockReturnValue(later);
  await act(async () => returnToTab());
};

describe('every page', () => {
  test.each(PAGES)('%s has its title and says when the data was collected', async (path, title) => {
    open(path);
    expect(await heading(title)).toBeTruthy();
    expect(await screen.findByText(COLLECTED)).toBeTruthy();
    expect(document.title, 'the title names no record').toMatch(/^(Vendors|Systems|Vendor|System|Connection|Breach lookup) · ReachMap$/);
  });
  const withData = PAGES.filter(([path]) => path !== '/lookup'); // the lookup loads nothing until someone searches
  test.each(withData)('%s says that it is loading', async (path) => {
    open(path, { '*': never });
    expect(await within(await screen.findByRole('main')).findByText('Loading…')).toBeTruthy();
    expect(screen.queryByText(/didn't load/)).toBeNull();
  });
  test.each(withData)('%s says that loading failed, and works after "Try again"', async (path, title) => {
    const { server, user } = open(path, { '*': broken });
    const main = within(await screen.findByRole('main'));
    expect((await main.findAllByText(/didn't load/)).length, 'failed').toBeGreaterThan(0);
    expect(main.getAllByText('Request ID: request-1').length, 'for the logs').toBeGreaterThan(0);
    expect(main.queryByText('Loading…'), 'no longer loading').toBeNull();
    server.answers = {};
    await user.click(main.getAllByRole('button', { name: 'Try again' })[0]!);
    expect(await heading(title), 'after trying again').toBeTruthy();
  });
  test.each(PAGES)('%s stays as it is when the sign-in ends', async (path, title) => {
    const { server } = open(path);
    await heading(title);
    await screen.findByText(COLLECTED);
    await waitFor(() => expect(screen.queryByText(/^Loading/)).toBeNull());
    const before = screen.getByRole('main').textContent;
    server.answers['*'] = redirected;
    await comeBack();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent, 'and how old the data is').toMatch(/^Your sign-in ended\. This page shows what was loaded at \d{1,2} \w{3} \d{4}, \d\d:\d\d E[SD]T\. Sign in again$/);
    const link = within(alert).getByRole('link', { name: 'Sign in again' });
    expect(link.getAttribute('target'), 'in a new tab, so that this page stays').toBe('_blank');
    expect(screen.getByRole('main').textContent, 'the page').toBe(before);
    server.answers = {};
    await act(async () => returnToTab());
    await waitFor(() => expect(screen.queryByRole('alert'), 'gone after signing in').toBeNull());
  });
  test.each(PAGES)('%s says that it is out of date when it cannot load again', async (path, title) => {
    const { server, user } = open(path);
    await heading(title);
    await screen.findByText(COLLECTED);
    await waitFor(() => expect(screen.queryByText(/^Loading/)).toBeNull());
    server.answers['*'] = unreachable;
    await comeBack();
    expect(await screen.findByText(/^Can't reach the app\. This page shows what was loaded at /)).toBeTruthy();
    expect(await heading(title), 'the page is still there').toBeTruthy();
    server.answers = {};
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText(/^Can't reach the app/)).toBeNull());
  });
  test.each(PAGES)('%s shows nothing but the refusal to someone without access', async (path) => {
    open(path, { '*': refused });
    expect(await heading("You don't have access")).toBeTruthy();
    expect(screen.queryByRole('navigation')).toBeNull();
  });
  test('someone who loses access no longer sees the map', async () => {
    const { server } = open('/vendors/parentco');
    await heading('ParentCo');
    server.answers['*'] = refused;
    await comeBack();
    expect(await heading("You don't have access")).toBeTruthy();
    expect(document.body.textContent).not.toContain('ParentCo');
  });
  test('the backup sign-in has a banner', async () => {
    open('/', { '/api/me': () => json({ ...PERSON, method: 'backup' }) });
    expect(await screen.findByText(/^You're signed in with the backup account\./)).toBeTruthy();
  });
  test('says when it could not check which account is signed in', async () => {
    const { server, user } = open('/', { '/api/me': broken });
    const text = await screen.findByText("Couldn't check which account you're signed in with.");
    expect(names(), 'the page is there').toHaveLength(10);
    server.answers = { '/api/me': () => json({ ...PERSON, method: 'backup' }) };
    await user.click(within(text.parentElement!).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/^You're signed in with the backup account\./)).toBeTruthy();
    expect(screen.queryByText(/^Couldn't check/)).toBeNull();
  });
  test('an ended sign-in is not a failed check', async () => {
    open('/', { '*': redirected });
    expect((await screen.findByRole('alert')).textContent).toBe('Your sign-in ended. Sign in again');
    expect(screen.queryByText(/^Couldn't check/)).toBeNull();
  });
  test('screen readers hear that the page is out of date', async () => {
    const { server } = open('/');
    await screen.findByText('10 vendors');
    const region = screen.getByRole('status', { name: 'Problems' });
    expect(region.textContent, 'there before its text, or it is not read').toBe('');
    server.answers['*'] = unreachable;
    await comeBack();
    await waitFor(() => expect(region.textContent).toMatch(/^Can't reach the app\./));
  });
  test('the usual sign-in has none', async () => {
    open('/');
    await screen.findByText(COLLECTED);
    expect(screen.queryByText(/backup account/)).toBeNull();
  });
  test('what the import says about its data is on every page', async () => {
    open('/top', { '/api/map': () => json({ ...mapAnswer(), notice: 'Demo data. All of it is made up.' }) });
    expect(await screen.findByText('Demo data. All of it is made up.')).toBeTruthy();
  });
  test('without an import there is no date to show', async () => {
    open('/', { '/api/map': () => json({ ...mapAnswer(), collected: null }) });
    expect(await screen.findByText('Collection date not recorded')).toBeTruthy();
  });
  test('when another person signs in, what the first one loaded and typed is gone', async () => {
    const { server, user } = open('/');
    await user.type(await search(), 'parent');
    server.answers['/api/me'] = () => json({ ...PERSON, actor: 'blair@example.com' });
    server.answers['/api/map'] = never;
    await act(async () => returnToTab());
    expect(await within(screen.getByRole('main')).findByText('Loading…')).toBeTruthy();
    expect(document.body.textContent, 'the map').not.toContain('ParentCo');
    expect((await search() as HTMLInputElement).value, 'the typed text').toBe('');
  });
  test.each(PAGES)('%s asks for no sensitive details', async (path, title) => {
    const { server } = open(path);
    await heading(title);
    await waitFor(() => expect(screen.queryByText(/^Loading/)).toBeNull());
    for (const request of server.requests) expect(request.path).toMatch(/^\/api\/(me|map|archived|record|history|lookup)\b/);
  });
});

describe('addresses', () => {
  test.each(['/nope', '/vendors', '/vendors/parentco/more', '/connections'])('%s is not found, with a way back', async (path) => {
    const { user } = open(path);
    expect(await heading('Page not found')).toBeTruthy();
    await user.click(within(screen.getByRole('main')).getByRole('link', { name: 'Go to vendors' }));
    expect(await heading('Vendors')).toBeTruthy();
  });
  test.each([['/vendors/nope', 'vendor'], ['/systems/nope', 'system'], ['/connections/nope', 'connection'], ['/vendors/a%20b', 'vendor'], ['/connections/%3Cb%3E', 'connection']])('%s: no such record', async (path, noun) => {
    open(path);
    expect(await heading('Record not found')).toBeTruthy();
    expect(screen.getByText(`There is no ${noun} with this ID.`)).toBeTruthy();
    expect(within(screen.getByRole('main')).getByRole('link', { name: 'Go to vendors' })).toBeTruthy();
  });
  test('the menu marks the page that is open', async () => {
    open('/systems');
    await heading('Systems');
    const current = within(screen.getByRole('navigation')).getAllByRole('link').filter((link) => link.getAttribute('aria-current') === 'page');
    expect(current.map((link) => link.textContent)).toEqual(['Systems']);
  });
});

describe('the vendors', () => {
  test('are filtered as you type, and the page says how many match', async () => {
    const { user } = open('/');
    await screen.findByText('10 vendors');
    expect(names(), 'all').toHaveLength(10);
    await user.type(await search(), 'level');
    expect(await screen.findByText('7 of 10 vendors match')).toBeTruthy();
    expect(names(), 'those that match').toHaveLength(7);
    await user.type(await search(), ' admin');
    expect(await screen.findByText('1 of 10 vendors match')).toBeTruthy();
    expect(names()).toEqual(['Level admin']);
    expect(screen.getByText('1 of 10 vendors match').getAttribute('role'), 'read aloud').toBe('status');
  });
  test('the search text is not in the address, the title or a request', async () => {
    const { user, address, server } = open('/');
    await user.type(await search(), 'parent');
    await screen.findByText('1 of 10 vendors match');
    expect(address()).toBe('/');
    expect(document.title).toBe('Vendors · ReachMap');
    expect(JSON.stringify(server.requests)).not.toContain('parent');
  });
  test.each([
    ['case', 'PARENTCO', 'parentco'], ['an ID', 'awkward', 'awkward'], ['spaces around it', '  parentco ', 'parentco'], ['a curly apostrophe', 'o’brien', 'awkward'],
    ['accents left out', 'eclair', 'folded'], ['accents added', 'ÉCLÀIR', 'folded'], ['a letter that is not an accented O', 'østers', 'folded'],
    ['a sigma at the end', 'ΟΔΟΣ', 'folded'], ['a sigma inside', 'οδοσ', 'folded'], ['spaces', 'éclair \u00a0 østers', 'folded'], ['punctuation', '=1+1', 'formula'],
  ])('search finds what the lookup finds: %s', async (_, q, id) => {
    open('/', { '/api/map': () => json(changed((map) => { map.vendors.push({ id: 'folded', name: 'Éclair \u00a0Østers ΟΔΟΣ', category: 'Software', ...NO_CONTACTS, version: 1, archived: 0 }); })) });
    fireEvent.change(await search(), { target: { value: q } });
    expect(await screen.findByText('1 of 11 vendors match')).toBeTruthy();
    expect(screen.getByRole('rowheader').querySelector('a')!.getAttribute('href')).toBe(`/vendors/${id}`);
  });
  test('a name with quotes and markup shows as text', async () => {
    open('/');
    const cell = await screen.findByRole('rowheader', { name: AWKWARD });
    expect(cell.querySelector('b')).toBeNull();
  });
  test('filter by status and by access level, and clear both', async () => {
    const { user } = open('/');
    await screen.findByText('10 vendors');
    await user.selectOptions(screen.getByLabelText('Status'), 'Unknown');
    expect(await screen.findByText('1 of 10 vendors match'), 'status').toBeTruthy();
    expect(names()).toEqual(['=1+1']);
    await user.selectOptions(screen.getByLabelText('Access'), 'Can change data');
    expect(names(), 'one of its two levels is enough').toEqual(['=1+1']);
    await user.selectOptions(screen.getByLabelText('Access'), 'Full or admin');
    expect(await screen.findByText('0 of 10 vendors match'), 'neither').toBeTruthy();
    expect(screen.getByText('No current vendor matches. Use a shorter word, clear the filters, or select “Show archived”.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('10 vendors'), 'cleared').toBeTruthy();
  });
  test('sort by a column, in both directions; what is not recorded comes last', async () => {
    const { user } = open('/');
    await screen.findByText('10 vendors');
    const header = (name: string) => screen.getByRole('columnheader', { name });
    expect(header('Relationship').getAttribute('aria-sort'), 'at first').toBe('ascending');
    expect(names(), 'nothing is known of any, so by name').toEqual([...names()].sort((a, b) => a!.localeCompare(b!)));
    await user.click(within(header('Name')).getByRole('button'));
    expect(header('Name').getAttribute('aria-sort')).toBe('ascending');
    expect(names()[0]).toBe('=1+1');
    await user.click(within(header('Name')).getByRole('button'));
    expect(header('Name').getAttribute('aria-sort')).toBe('descending');
    expect(names()[0], 'Z to A').toBe('ParentCo');
    for (const direction of ['ascending', 'descending']) {
      await user.click(within(header('Owner')).getByRole('button'));
      expect(header('Owner').getAttribute('aria-sort')).toBe(direction);
      expect(names()[0], `owner, ${direction}`).toBe('ParentCo');
    }
    await user.click(within(header('Access')).getByRole('button'));
    expect(names().at(-1), 'lowest last').toBe('Level sign-in');
  });
  test('every access level is in words', async () => {
    open('/');
    await screen.findByText('10 vendors');
    for (const label of Object.values(ACCESS_LABELS)) expect(within(screen.getByRole('table')).getAllByText(label).length, label).toBeGreaterThan(0);
  });
  test('nothing recorded, recorded as empty, and no connections read differently', async () => {
    open('/', { '/api/map': () => json(changed((map) => { map.vendors.push({ id: 'new', name: 'New', category: 'Software', ...NO_CONTACTS, version: 1, archived: 0 }); })) });
    const cells = async (name: string) => within((await screen.findByRole('rowheader', { name })).closest('tr')!).getAllByRole('cell').map((cell) => cell.textContent);
    expect(await cells('Level read'), 'an owner that nobody recorded').toEqual(['Can read data', '1', 'Not known yet', 'Paid', 'Not recorded', 'Software']);
    expect(await cells(AWKWARD), 'an owner recorded as empty').toEqual(['Full or admin', '1', 'Not known yet', 'Paid', 'Recorded as empty', 'Software']);
    expect(await cells('New'), 'no use and no connections').toEqual(['No current connections', '0', 'Not known yet', 'Not recorded', 'Not recorded', 'Software']);
  });
  test('an empty map is not a search without a match', async () => {
    open('/', { '/api/map': () => json({ systems: [], vendors: [], vendorUses: [], connections: [], dataItems: [], reports: [], collected: '2026-01-02' }) });
    expect(await screen.findByText('No current vendors are recorded. Archived ones are hidden.')).toBeTruthy();
    expect(screen.queryByText(/match/)).toBeNull();
    await userEvent.click(screen.getByLabelText('Show archived'));
    expect(await screen.findByText('No vendors are recorded yet.'), 'with archived ones').toBeTruthy();
  });
  test.each(['/', '/systems'])('%s: before an import, it says so, and offers no form that could not be finished', async (path) => {
    const empty = { systems: [], vendors: [], vendorUses: [], connections: [], dataItems: [], reports: [], collected: null };
    open(path, { '/api/map': () => json(empty), '/api/archived': () => json(empty) });
    const FIRST = 'Before you can add anything, import an inventory as README.md describes.';
    expect(await screen.findByText(FIRST)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Add/ })).toBeNull();
    await userEvent.click(screen.getByLabelText('Show archived'));
    expect(screen.getByText(FIRST), 'with archived ones').toBeTruthy();
  });
  test('are cards on a phone, with a list to sort by', async () => {
    screenWidth.wide = false;
    const { user } = open('/');
    await screen.findByText('10 vendors');
    expect(screen.queryByRole('table')).toBeNull();
    const cards = () => within(screen.getByRole('list', { name: 'Vendors' })).getAllByRole('listitem');
    expect(cards()).toHaveLength(10);
    await user.selectOptions(screen.getByLabelText('Sort by'), 'Name, Z to A');
    expect(within(cards()[0]!).getByRole('link').textContent).toBe('ParentCo');
    expect(texts(cards()[0]!), 'what is recorded').toEqual(['Full or admin and 2 othersA source reported: Can change data', '3 connections', 'Not known yet', 'Status: Paid', 'Owner: Alex Example']);
    expect(texts(cards()[1]!), 'an owner recorded as empty').toEqual(['Full or admin', '1 connection', 'Not known yet', 'Status: Paid']);
    await user.selectOptions(screen.getByLabelText('Sort by'), 'Category, A to Z');
    for (const card of cards()) expect(texts(card).at(-1), 'what the order is by').toMatch(/^Category: (Helpdesk|Software)$/);
  });
  const withLevels = (levels: MapAnswer['connections'][number]['accessLevel'][]) => ({
    '/api/map': () => json(changed((map) => { map.connections = levels.map((accessLevel, i) => ({ ...connection('mail-read'), id: `c-${i}`, accessLevel })); })),
  });
  const accessOf = () => texts(screen.getByRole('link', { name: 'Level read' }).closest('li')!)[0];
  test.each<[string, Parameters<typeof withLevels>[0], string]>([
    ['beside the highest known level', ['write', 'unknown', 'read', 'sign-in'], 'Can change dataRights not confirmed and 2 others'],
    ['above every known level', ['unknown', 'read'], 'Rights not confirmedCan read data'],
    ['below admin', ['admin', 'unknown'], 'Full or adminRights not confirmed'],
    ['alone', ['unknown'], 'Rights not confirmed'],
    ['not there', ['write', 'read'], 'Can change data and 1 other'],
  ])('a card names unknown rights, which could be admin: %s', async (_, levels, text) => {
    screenWidth.wide = false;
    open('/', withLevels(levels));
    await screen.findByText('10 vendors');
    expect(accessOf()).toBe(text);
  });
  test('a card shows the level that the filter matched', async () => {
    screenWidth.wide = false;
    const { user } = open('/', withLevels(['admin', 'unknown', 'read', 'sign-in']));
    await screen.findByText('10 vendors');
    await user.selectOptions(screen.getByLabelText('Access'), 'Sign-in only');
    await screen.findByText(/^\d+ of 10 vendors match$/);
    expect(accessOf()).toBe('Full or adminRights not confirmedSign-in only and 1 other');
  });
  test('without connections say so on a card, once', async () => {
    screenWidth.wide = false;
    open('/', { '/api/map': () => json(changed((map) => { map.connections = []; })) });
    await screen.findByText('10 vendors');
    expect(texts(screen.getByRole('link', { name: 'ParentCo' }).closest('li')!)).toEqual(['No current connections', 'Not known yet', 'Status: Paid', 'Owner: Alex Example']);
  });
  test('archived ones are hidden until asked for, and then marked', async () => {
    const old = mapAnswer(1);
    old.vendors.push({ id: 'gone', name: 'Gone Ltd', category: 'Software', ...NO_CONTACTS, version: 2, archived: 1 });
    const { user, server } = open('/', { '/api/archived': () => json(old) });
    await screen.findByText('10 vendors');
    expect(document.body.textContent).not.toContain('Gone Ltd');
    expect(server.requests.map((r) => r.path), 'not loaded yet').not.toContain('/api/archived');
    await user.click(screen.getByLabelText('Show archived'));
    expect(await screen.findByText('11 vendors')).toBeTruthy();
    expect((await screen.findByRole('rowheader', { name: /Gone Ltd/ })).textContent).toBe('Gone LtdArchived');
  });
  test('an archived contract counts only while archived records are shown, and is marked', async () => {
    const { answers, old } = archive((r) => r.id === 'example-org:level-read' || r.id === 'docs'); // docs: so that the archived ones load at once
    Object.assign(old.vendorUses[0]!, { status: 'trial', owner: 'Old Owner' });
    const { user, server } = open('/', answers);
    await screen.findByText('10 vendors');
    await waitFor(() => expect(server.requests.map((r) => r.path)).toContain('/api/archived'));
    const cells = () => within(screen.getByRole('rowheader', { name: 'Level read' }).closest('tr')!).getAllByRole('cell').map((cell) => cell.textContent);
    const statuses = () => within(screen.getByLabelText('Status')).getAllByRole('option').map((option) => option.textContent);
    expect(cells(), 'hidden').toEqual(['Can read data', '1', 'Not known yet', 'Not recorded', 'Not recorded', 'Software']);
    expect(statuses(), 'hidden').toEqual(['All', 'Paid', 'Unknown', 'Not recorded']);
    await user.click(screen.getByLabelText('Show archived'));
    expect(cells(), 'shown').toEqual(['Can read data', '1', 'Not known yet', 'TrialArchived', 'Old OwnerArchived', 'Software']);
    expect(statuses(), 'shown').toEqual(['All', 'Paid', 'Trial', 'Unknown']);
  });
  test('an archived contract is marked on a card, before a text that can be cut off', async () => {
    screenWidth.wide = false;
    const { user } = open('/', archive((r) => r.id === 'example-org:level-read').answers);
    await screen.findByText('10 vendors');
    await user.click(screen.getByLabelText('Show archived'));
    const card = () => texts(screen.getByRole('link', { name: 'Level read' }).closest('li')!);
    await waitFor(() => expect(card()).toEqual(['Can read data', '1 connection', 'Not known yet', 'Status: Archived Paid']));
  });
  test('count a connection whose system is archived', async () => {
    open('/', archive((r) => r.id === 'docs').answers);
    const cells = () => within(screen.getByRole('rowheader', { name: 'ParentCo' }).closest('tr')!).getAllByRole('cell').map((cell) => cell.textContent);
    await waitFor(() => expect(cells()[1]).toBe('3'));
  });
  test('the Status filter offers the usual words, one "Other" for every sentence, and what is not recorded', async () => {
    const sentences = Array.from({ length: 60 }, (_, i) => `Paid by the parent company until review number ${i}, then to be decided by whoever owns the budget`);
    const map = changed((m) => {
      const use = m.vendorUses[0]!;
      sentences.forEach((status, i) => {
        m.vendors.push({ id: `s-${i}`, name: `S ${i}`, category: 'Software', ...NO_CONTACTS, version: 1, archived: 0 });
        m.vendorUses.push({ ...use, id: `example-org:s-${i}`, vendorId: `s-${i}`, status });
      });
      m.vendors.push({ id: 'none', name: 'None', category: 'Software', ...NO_CONTACTS, version: 1, archived: 0 });
    });
    const { user, server } = open('/', { '/api/map': () => json(map) });
    await screen.findByText('71 vendors');
    const status = screen.getByLabelText<HTMLSelectElement>('Status');
    expect([...status.options].map((o) => o.textContent)).toEqual(['All', 'Paid', 'Unknown', 'Other', 'Not recorded']);
    for (const [option, count] of [['Other', 60], ['Paid', 9], ['Unknown', 1], ['Not recorded', 1]] as const) {
      await user.selectOptions(status, option);
      expect(await screen.findByText(`${count} of 71 vendors match`), option).toBeTruthy();
    }
    await user.selectOptions(status, 'Other');
    server.answers['/api/map'] = () => json(mapAnswer());
    await comeBack();
    expect(await screen.findByText('0 of 10 vendors match')).toBeTruthy();
    expect(status.selectedOptions[0]!.textContent, 'still shown').toBe('Other');
  });
  test('say what can be missing while a count waits for archived records', async () => {
    const { user } = open('/', { ...archive((r) => r.id === 'docs').answers, '/api/archived': never });
    await screen.findByText('10 vendors');
    expect(screen.getByText('Loading archived records, so connections and access levels can be missing…')).toBeTruthy();
    await user.selectOptions(screen.getByLabelText('Access'), 'Sign-in only');
    await user.type(await search(), 'parentco');
    expect(await screen.findByText('0 of 10 vendors match')).toBeTruthy();
    expect(screen.queryByText(/^No current vendor matches/), 'one could').toBeNull();
  });
  test('say only that archived records are loading when nothing else needs them', async () => {
    const { user } = open('/', { '/api/archived': never });
    await screen.findByText('10 vendors');
    await user.click(screen.getByLabelText('Show archived'));
    expect(await screen.findByText('Loading archived records…')).toBeTruthy();
  });
  test('a card has a line of its own for each contract, so that no archived mark is cut off', async () => {
    screenWidth.wide = false;
    const old = mapAnswer(1);
    const use = mapAnswer().vendorUses.find((u) => u.vendorId === 'level-read')!;
    old.vendorUses.push({ ...use, id: 'other-org:level-read', orgId: 'other-org', status: 'trial', archived: 1 });
    const { user } = open('/', { '/api/archived': () => json(old) });
    await screen.findByText('10 vendors');
    await user.click(screen.getByLabelText('Show archived'));
    const lines = () => [...screen.getByRole('link', { name: 'Level read' }).closest('li')!.querySelectorAll('.line-clamp-1')].map((line) => line.textContent);
    await waitFor(() => expect(lines()).toEqual(['Status: Paid', 'Status: Archived Trial']));
  });
  test('say so when the archived records that a count needs did not load', async () => {
    open('/', { ...archive((r) => r.id === 'docs').answers, '/api/archived': broken });
    expect(await screen.findByText("The archived records didn't load, so connections and access levels can be missing.")).toBeTruthy();
  });
  test('a filter that no record has any more is still shown, and can be cleared', async () => {
    const { user, server } = open('/');
    await screen.findByText('10 vendors');
    await user.selectOptions(screen.getByLabelText('Status'), 'Unknown');
    server.answers['/api/map'] = () => json(changed((map) => { for (const use of map.vendorUses) use.status = 'paid'; }));
    await comeBack();
    expect(await screen.findByText('0 of 10 vendors match')).toBeTruthy();
    const status = screen.getByLabelText<HTMLSelectElement>('Status');
    expect(status.selectedOptions[0]!.textContent).toBe('Unknown');
    await user.selectOptions(status, 'All');
    expect(await screen.findByText('10 vendors')).toBeTruthy();
  });
  test('when archived ones fail to load, the page says so and keeps the others', async () => {
    const { user, server } = open('/', { '/api/archived': broken });
    await screen.findByText('10 vendors');
    await user.click(screen.getByLabelText('Show archived'));
    expect(await screen.findByText("The archived records didn't load.")).toBeTruthy();
    expect(names()).toHaveLength(10);
    await user.type(await search(), 'zzz');
    expect(await screen.findByText('0 of 10 vendors match')).toBeTruthy();
    expect(screen.queryByText(/^No (current )?vendor matches/), 'an archived one could').toBeNull();
    server.answers = {};
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/^No vendor matches/)).toBeTruthy();
    expect(screen.queryByText("The archived records didn't load.")).toBeNull();
  });
  test('loading again in the background keeps the text, the filter and the order', async () => {
    const { user, server } = open('/');
    await user.type(await search(), 'level');
    await user.selectOptions(screen.getByLabelText('Access'), 'Can read data');
    await user.dblClick(within(screen.getByRole('columnheader', { name: 'Name' })).getByRole('button'));
    server.answers['/api/map'] = () => json(changed((map) => { map.vendors.push({ id: 'level-new', name: 'Level new', category: 'Software', ...NO_CONTACTS, version: 1, archived: 0 }); }));
    await comeBack();
    expect(await screen.findByText('1 of 11 vendors match'), 'the new data is there').toBeTruthy();
    expect((await search() as HTMLInputElement).value, 'text').toBe('level');
    expect((screen.getByLabelText('Access') as HTMLSelectElement).value, 'filter').toBe('read');
    expect(screen.getByRole('columnheader', { name: 'Name' }).getAttribute('aria-sort'), 'order').toBe('descending');
  });
  test('the text and the filter are still there on the way back from a vendor', async () => {
    const { user, history } = open('/');
    await user.type(await search(), 'parent');
    await user.click(await screen.findByRole('link', { name: 'ParentCo' }));
    await heading('ParentCo');
    act(() => history.back());
    await heading('Vendors');
    expect((await search() as HTMLInputElement).value).toBe('parent');
    expect(await screen.findByText('1 of 10 vendors match')).toBeTruthy();
  });
  test('a long list starts with 200 and says how many there are', async () => {
    const many = changed((map) => { map.vendors = Array.from({ length: 450 }, (_, i) => ({ id: `v-${i}`, name: `V ${i}`, category: 'Software', ...NO_CONTACTS, version: 1, archived: 0 as const })); });
    const { user } = open('/', { '/api/map': () => json(many) });
    expect(await screen.findByText('Showing 200 of 450')).toBeTruthy();
    expect(names()).toHaveLength(200);
    await user.click(screen.getByRole('button', { name: 'Show 200 more' }));
    expect(names()).toHaveLength(400);
    await user.click(screen.getByRole('button', { name: 'Show 50 more' }));
    expect(names()).toHaveLength(450);
    expect(screen.queryByText(/^Showing/)).toBeNull();
  });
});

describe('the systems', () => {
  test('have their number of connections and of data items', async () => {
    const { user } = open('/systems');
    expect(await screen.findByText('3 systems')).toBeTruthy();
    const cells = (name: string) => within(screen.getByRole('rowheader', { name }).closest('tr')!).getAllByRole('cell').map((cell) => cell.textContent);
    expect(cells('Desk')).toEqual(['ParentCo', '2', '2']);
    expect(cells('Mail')).toEqual(['Not recorded', '7', '0']);
    await user.type(await search(), 'dés');
    expect(await screen.findByText('1 of 3 systems match')).toBeTruthy();
  });
});

describe('on a phone', () => {
  test('a system is a short card', async () => {
    screenWidth.wide = false;
    open('/systems');
    await screen.findByText('3 systems');
    const card = (name: string) => screen.getByRole('link', { name }).closest('li')!;
    expect(texts(card('Desk'))).toEqual(['Vendor: ParentCo', '2 connections', '2 kinds of data']);
    expect(texts(card('Mail')), 'nothing for what is not recorded').toEqual(['7 connections', '0 kinds of data']);
  });
  test('a connection is a short card on the page of a vendor, and keeps every detail in the lookup', async () => {
    screenWidth.wide = false;
    const page = open('/vendors/parentco');
    const [card] = within(await screen.findByRole('region', { name: '3 connections' })).getAllByRole('article');
    expect(texts(card!)).toEqual(['Full or admin', 'Enabled', 'Data: tickets, contacts; and "notes"', 'Relationship: Not known yet']);
    expect(card!.textContent, 'steps are recorded').not.toContain('No turn-off steps recorded');
    await page.user.click(screen.getByRole('link', { name: 'Breach lookup' }));
    await ask(page, 'parentco');
    const [full] = within(await screen.findByRole('region', { name: 'ParentCo' })).getAllByRole('article');
    expect([...full!.querySelectorAll('dt')].map((dt) => dt.textContent)).toEqual(['How to turn it off', 'Access', 'Who can act', 'Next', 'Data there', 'Status', 'Data moves', 'Data', 'Vendor relationship']);
  });
});

describe('a short card of a connection', () => {
  test.each([['nothing', null], ['empty text', ''], ['spaces', '  ']])('says that there are no steps to turn it off: %s', async (_, turnOff) => {
    screenWidth.wide = false;
    open('/vendors/parentco', { '/api/map': () => json(changed((map) => { map.connections.find((c) => c.id === 'docs-reader')!.turnOff = turnOff; })) });
    await heading('ParentCo');
    expect(texts(screen.getByRole('link', { name: 'Docs to =1+1' }).closest('article')!)).toEqual(['Can read data', 'Enabled', 'Data: documents', 'Relationship: Not known yet', 'No turn-off steps recorded']);
  });
});

describe('a vendor', () => {
  test('has its connections, highest access first, with those of its systems', async () => {
    open('/vendors/parentco');
    await heading('ParentCo');
    const connections = within(screen.getByRole('region', { name: '3 connections' }));
    expect(connections.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([`${AWKWARD} to Desk`, '=1+1 to Desk', 'Docs to =1+1']);
  });
  test('has its systems, the data they hold with every count, and its contract', async () => {
    open('/vendors/parentco');
    await heading('ParentCo');
    expect(within(screen.getByRole('region', { name: '2 systems' })).getAllByRole('link').map((a) => a.textContent)).toEqual(['Desk', 'Docs']);
    const data = screen.getByRole('region', { name: '2 kinds of data' });
    expect(within(data).getByRole('list', { name: 'Counts of Tickets' }).textContent, 'both counts').toBe('1,200counted by a person2 Jan 2026Counted by hand1,350from demo-pull3 Jan 2026');
    expect(data.textContent, 'sensitivity').toContain('Confidential');
    const contacts = within(data).getByRole('heading', { name: 'Contacts' }).closest('li')!;
    expect(valueOf('Count', contacts), 'no count is not zero').toBe('Not recorded');
    const contract = screen.getByRole('region', { name: 'Contract and due diligence' });
    for (const [label, value] of [['Status', 'Paid'], ['Owner', 'Alex Example'], ['Renewal date', '1 Mar 2026'], ['Cost', '$1,200 a year'], ['Last reviewed', '1 Dec 2025'], ['Due diligence review date', '30 Nov 2025'], ['Notes', 'NOTES-MARKER'], ['Payment evidence', 'PAYMENT-MARKER']]) {
      expect(valueOf(label!, contract), label).toBe(value);
    }
  });
  test('links to stored addresses without telling them where the reader came from', async () => {
    open('/vendors/parentco');
    const link = await screen.findByRole('link', { name: 'https://docs.example.com/parentco' });
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.getAttribute('referrerpolicy')).toBe('no-referrer');
  });
  test.each([
    'javascript:alert(1)', 'http://docs.example.com/a', 'data:text/html,x', '//evil.example.com', 'https://alex:pw@docs.example.com/',
    'https://share.1password.com/s#example', `https://docs.example.com/?key=${'A1b2'.repeat(12)}`,
  ])('does not link to %s', async (contractLink) => {
    open('/vendors/parentco', { '/api/map': () => json(changed((map) => { map.vendorUses.find((use) => use.vendorId === 'parentco')!.contractLink = contractLink; })) });
    await heading('ParentCo');
    const field = [...document.querySelectorAll('dt')].find((dt) => dt.textContent === 'Contract link')!.nextElementSibling!;
    expect(field.querySelector('a')).toBeNull();
    expect(field.textContent).toBe('This address is not safe to open.');
  });
  test.each(['/vendors/parentco', '/systems/desk'])('%s says when the reports of sources are missing', async (path) => {
    open(path, { [`/api/record${path.replace('s/', '/')}`]: broken });
    expect(await screen.findByText("What sources reported didn't load.")).toBeTruthy();
    expect(screen.getByRole('region', { name: /connections$/ })).toBeTruthy();
  });
  test('says that credentials exist, without showing them', async () => {
    open('/vendors/parentco');
    expect(await screen.findByText('1 credential is linked.')).toBeTruthy();
  });
  test('without a recorded use has no contract to show, which is not an empty one', async () => {
    open('/vendors/parentco', { '/api/map': () => json(changed((map) => { map.vendorUses = []; })) });
    await heading('ParentCo');
    expect(await within(screen.getByRole('region', { name: 'Contract and due diligence' })).findByText('Not recorded')).toBeTruthy();
  });
  test('without connections, systems or data says so', async () => {
    open('/vendors/level-read', { '/api/map': () => json(changed((map) => { map.connections = []; })) });
    await heading('Level read');
    for (const name of ['No connections', 'No systems', 'No kinds of data']) expect(await screen.findByRole('heading', { level: 2, name }), name).toBeTruthy();
  });
  describe('what is archived and not shown', () => {
    const [HEADINGS, KINDS] = [['connections', 'systems', 'kinds of data'], ['connection', 'system', 'kind of data']];
    const old = () => archive(() => true);
    const section = (name: string) => screen.getByRole('region', { name });
    test('is counted on a vendor page, in the words of the lookup, and nothing says that there is none', async () => {
      const { answers } = archive((r, kind) => (kind === 'connections') || (kind === 'systems' && r.id === 'desk') || kind === 'dataItems');
      const { user } = open('/vendors/parentco', { ...answers });
      await heading('ParentCo');
      const parts = { 'No current connections': '3 archived connections are not listed here.', '1 system': '1 archived system is not listed here.', 'No current kinds of data': '2 archived kinds of data are not listed here.' };
      for (const [name, text] of Object.entries(parts)) expect(within(await screen.findByRole('region', { name })).getByText(text), name).toBeTruthy();
      await user.click(screen.getByLabelText('Show archived'));
      await screen.findByRole('region', { name: '2 systems' });
      expect(screen.queryByText(/not listed here/), 'when all are shown').toBeNull();
    });
    test('is said without a number while it loads and if it did not load', async () => {
      for (const answer of [never, broken]) {
        const page = open('/vendors/level-read', { ...old().answers, '/api/map': () => json(changed((map) => { map.connections = []; map.systems = []; map.dataItems = []; })), '/api/archived': answer });
        await heading('Level read');
        if (answer === broken) await screen.findByText(/^The archived records didn't load/);
        for (const [i, noun] of HEADINGS.entries()) expect(within(section(`No current ${noun}`)).getByText(`Any archived ${noun} are not listed here.`), `${KINDS[i]}, ${answer.name}`).toBeTruthy();
        page.unmount();
      }
    });
    test('is counted on the page of a system too, and nothing is said if nothing is archived', async () => {
      const page = open('/systems/desk', archive((_, kind) => kind === 'connections').answers);
      await heading('Desk');
      expect(await within(await screen.findByRole('region', { name: 'No current connections' })).findByText('2 archived connections are not listed here.')).toBeTruthy();
      expect(within(section('2 kinds of data')).queryByText(/not listed here/), 'data').toBeNull();
      page.unmount();
      open('/systems/desk');
      await heading('Desk');
      await waitFor(() => expect(screen.queryByText(/not listed here/)).toBeNull());
      expect(section('2 connections')).toBeTruthy();
    });
    test('is said without a number on the page of a system if it did not load', async () => {
      open('/systems/desk', { '/api/archived': broken });
      await heading('Desk');
      await screen.findByText(/^The archived records didn't load/);
      expect(within(section('2 connections')).getByText('Any archived connections are not listed here.')).toBeTruthy();
    });
    test('is said in the sheet of a box of the chart', async () => {
      const page = open('/vendors/parentco', archive((_, kind) => kind === 'dataItems').answers);
      await heading('ParentCo');
      await page.user.click((await screen.findAllByRole('button', { name: /^ParentCo, vendor/ }))[0]!);
      const sheet = within(await screen.findByRole('dialog'));
      expect(within(sheet.getByRole('region', { name: 'No current kinds of data' })).getByText('2 archived kinds of data are not listed here.')).toBeTruthy();
    });
    test('the map counts the archived connections between systems only', async () => {
      const between = { ...connection('docs-reader'), id: 'between', fromVendorId: null, fromSystemId: 'desk', toVendorId: null, toSystemId: 'docs', archived: 1 as const };
      const gone = { ...mapAnswer(1), connections: [between, { ...connection('old-desk'), id: 'other', archived: 1 as const }] };
      const page = open('/map', { '/api/archived': () => json(gone) });
      expect(await within(await screen.findByRole('region', { name: 'No current connections between systems' })).findByText('1 archived connection is not listed here.')).toBeTruthy();
      page.unmount();
      open('/map', { '/api/archived': broken });
      expect(within(await screen.findByRole('region', { name: 'No current connections between systems' })).getByText('Any archived connections are not listed here.')).toBeTruthy();
    });
  });
  test('has its history, of the vendor and of its contract, newest first', async () => {
    const at = '2026-01-05T10:00:00.000Z';
    open('/vendors/parentco', {
      '/api/history/vendor_use/example-org%3Aparentco': () => json({ changes: [{ version: 2, action: 'edit', actor: 'alex@example.com', kind: 'person', reason: 'Yearly review', at, fields: [{ field: 'owner', old: null, new: 'Alex Example' }, { field: 'notes', old: '', new: '(hidden)' }] }] }),
    });
    const history = within(await screen.findByRole('region', { name: 'History' }));
    const entries = await history.findAllByRole('listitem');
    expect(entries[0]!.textContent).toContain('Changed by alex@example.com');
    expect(entries[0]!.textContent).toContain('5 Jan 2026, 05:00 EST');
    expect(entries[0]!.textContent).toContain('Reason: Yearly review');
    expect(valueOf('Owner', entries[0]!)).toBe('Before: Not recordedAfter: Alex Example');
    expect(valueOf('Notes', entries[0]!)).toBe('Before: Recorded as emptyAfter: (hidden)');
    expect(entries[1]!.textContent).toContain('Added by import');
  });
  const VENDOR_HISTORY = '/api/history/vendor/parentco';
  test.each([
    ['its history', "The history didn't load.", { [VENDOR_HISTORY]: broken, '/api/history/vendor_use/example-org%3Aparentco': broken }],
    ['part of its history', "Part of the history didn't load.", { [VENDOR_HISTORY]: broken }],
  ])('says that %s failed, and keeps the rest', async (_, message, answers) => {
    open('/vendors/parentco', answers);
    await heading('ParentCo');
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.getByRole('region', { name: '3 connections' })).toBeTruthy();
  });
  test('that is archived is found by its address, marked, and shows what belonged to it', async () => {
    const [current, old] = [structuredClone(mapAnswer()), mapAnswer(1)];
    const isGone = (r: { id: string; vendorId?: string | null }) => r.id === 'level-read' || r.vendorId === 'level-read';
    for (const key of ['vendors', 'vendorUses', 'connections'] as const) {
      const list = current[key] as { id: string; archived: 0 | 1 }[];
      (old[key] as object[]).push(...list.filter(isGone).map((r) => ({ ...r, archived: 1 })));
      (current[key] as object[]) = list.filter((r) => !isGone(r));
    }
    open('/vendors/level-read', { '/api/map': () => json(current), '/api/archived': () => json(old) });
    await heading('Level read');
    expect(screen.getByText('This vendor is archived.')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: '1 connection' })).getByText('Archived')).toBeTruthy();
  });
  test('hides an archived contract, says that there is one, and marks it when shown', async () => {
    const { answers, old } = archive((r) => r.id === 'example-org:level-read');
    old.vendorUses[0]!.owner = 'Old Owner';
    const { user } = open('/vendors/level-read', answers);
    await heading('Level read');
    const contract = () => screen.getByRole('region', { name: 'Contract and due diligence' });
    expect(await within(contract()).findByText('1 archived contract is hidden. Select “Show archived” to see it.')).toBeTruthy();
    expect(contract().textContent, 'hidden').not.toContain('Old Owner');
    await user.click(screen.getByLabelText('Show archived'));
    expect(valueOf('Owner', contract()), 'shown').toBe('Old Owner');
    expect(within(contract()).getByRole('heading', { level: 3 }).textContent, 'marked').toBe('example-orgArchived');
    expect(within(contract()).queryByText(/is hidden/)).toBeNull();
  });
  test('has the connection that names one of its archived systems, as the lookup does', async () => {
    const { server } = open('/vendors/parentco', archive((r) => r.id === 'docs').answers);
    const region = await screen.findByRole('region', { name: '3 connections' });
    expect(within(region).getByRole('link', { name: 'Docs to =1+1' })).toBeTruthy();
    expect(server.requests.filter((r) => r.path === '/api/archived')).toHaveLength(1);
  });
  test('says that a connection can still be missing while the archived records load', async () => {
    open('/vendors/parentco', { ...archive((r) => r.id === 'docs').answers, '/api/archived': never });
    await screen.findByRole('region', { name: '2 connections' });
    expect(screen.getByText('Loading archived records, so connections and an archived contract can be missing…')).toBeTruthy();
  });
  test('does not say that a contract is not recorded before the archived records have loaded', async () => {
    const { answers } = archive((r) => r.id === 'example-org:level-read');
    let load = () => {};
    const { server, user } = open('/vendors/level-read', { ...answers, '/api/archived': () => new Promise((_, fail) => { load = () => fail(new TypeError('Failed to fetch')); }) });
    await heading('Level read');
    const contract = () => screen.getByRole('region', { name: 'Contract and due diligence' });
    expect(screen.getByText(/^Loading archived records, so /)).toBeTruthy();
    expect(within(contract()).getByText('Loading…'), 'loading').toBeTruthy();
    expect(within(contract()).queryByText('Not recorded'), 'loading').toBeNull();
    server.answers['/api/archived'] = broken;
    load();
    await screen.findByText(/^The archived records didn't load, so/);
    expect(within(contract()).getByText('No current contract is recorded.'), 'failed').toBeTruthy();
    expect(within(contract()).queryByText('Not recorded'), 'failed').toBeNull();
    server.answers = { ...answers, '/api/archived': () => json(mapAnswer(1)) };
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await within(contract()).findByText('Not recorded'), 'loaded, and there is none').toBeTruthy();
  });
  test('says what can be missing when the archived records did not load', async () => {
    open('/vendors/parentco', { ...archive((r) => r.id === 'docs').answers, '/api/archived': broken });
    await screen.findByRole('region', { name: '2 connections' });
    expect(await screen.findByText("The archived records didn't load, so connections and an archived contract can be missing.")).toBeTruthy();
  });
  test('shows archived connections only when asked', async () => {
    const [current, old] = [structuredClone(mapAnswer()), mapAnswer(1)];
    old.connections.push({ ...connection('old-desk'), archived: 1 });
    current.connections = current.connections.filter((c) => c.id !== 'old-desk');
    const { user } = open('/vendors/parentco', { '/api/map': () => json(current), '/api/archived': () => json(old) });
    await screen.findByRole('region', { name: '2 connections' });
    await user.click(screen.getByLabelText('Show archived'));
    expect(within(await screen.findByRole('region', { name: '3 connections' })).getByText('Archived')).toBeTruthy();
  });
});

describe('a system', () => {
  test('has its vendor, connections, data and history', async () => {
    open('/systems/desk');
    await heading('Desk');
    expect(screen.getByRole('link', { name: 'ParentCo' }).getAttribute('href')).toBe('/vendors/parentco');
    for (const name of ['2 connections', '2 kinds of data', 'History']) expect(screen.getByRole('region', { name }), name).toBeTruthy();
  });
  test('without a vendor says "Not recorded"', async () => {
    open('/systems/mail');
    await heading('Mail');
    expect(valueOf('Vendor')).toBe('Not recorded');
  });
});

describe('a connection', () => {
  test('shows the recorded access level and what a source reported, with its date', async () => {
    open('/connections/docs-reader');
    await heading('Docs to =1+1');
    await screen.findByText(/^demo-pull reported/);
    const access = valueOf('Access level');
    expect(access).toBe('Can read datademo-pull reported: Can change data, on 3 Jan 2026Use this value');
  });
  test('says when a source agrees', async () => {
    open('/connections/docs-reader', {
      '/api/record/connection/docs-reader': () => json({ record: connection('docs-reader'), credentialCount: 0, observations: [{ ...observations[0]!, value: 'read' }, { ...observations[0]!, id: 2, field: 'dataTypes', value: ['documents'] }, { ...observations[0]!, id: 3, field: 'owner', value: null }] }),
    });
    await screen.findAllByText(/^demo-pull reported/);
    expect(valueOf('Access level')).toBe('Can read datademo-pull reported the same, on 3 Jan 2026');
    expect(valueOf('Data'), 'a list').toBe('documentsdemo-pull reported the same, on 3 Jan 2026');
    expect(valueOf('Owner'), 'nothing').toBe('Not recordeddemo-pull reported the same, on 3 Jan 2026');
  });
  test('has the steps to turn it off before anything else', async () => {
    open('/connections/docs-reader');
    await heading('Docs to =1+1');
    const headings = within(screen.getByRole('main')).getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings[0]).toBe('How to turn it off');
    expect(within(screen.getByRole('region', { name: 'How to turn it off' })).getByText('Remove the key.')).toBeTruthy();
  });
  test('without steps to turn it off says "Not recorded"', async () => {
    open('/connections/docs-reader', { '/api/record/connection/docs-reader': () => json({ record: { ...connection('docs-reader'), turnOff: null }, credentialCount: 0, observations: [] }) });
    await heading('Docs to =1+1');
    expect(await within(screen.getByRole('region', { name: 'How to turn it off' })).findByText('Not recorded')).toBeTruthy();
  });
  test('shows every ordinary field', async () => {
    const filled = {
      ...connection('awkward-desk'), accessDetail: 'V-DETAIL', signIn: 'V-SIGNIN', turnOff: 'V-OFF', owner: 'V-OWNER', lastUsedEvidence: 'V-EVIDENCE', lastReviewed: '2025-01-09',
      source: 'V-SOURCE', confidence: 'V-CONFIDENCE', flags: ['V-FLAG-1', 'V-FLAG-2'], finding: 'V-FINDING', priority: 2, version: 7,
    };
    open('/connections/awkward-desk', { '/api/record/connection/awkward-desk': () => json({ record: filled, credentialCount: 2, observations: [] }) });
    await screen.findByText('V-DETAIL');
    const main = screen.getByRole('main');
    expect(main.textContent, 'turn off').toContain('V-OFF');
    const expected: Record<string, string> = {
      Vendor: AWKWARD, From: AWKWARD, To: 'Desk', Direction: 'Both ways', Data: 'ticketscontacts; and "notes"', 'Access level': 'Full or admin', 'Access detail': 'V-DETAIL', 'Sign-in': 'V-SIGNIN',
      Owner: 'V-OWNER', Status: 'Enabled', 'Last used': '31 Dec 2025', 'Evidence of last use': 'V-EVIDENCE', 'Last reviewed': '9 Jan 2025', Source: 'V-SOURCE', Confidence: 'V-CONFIDENCE',
      Flags: 'V-FLAG-1V-FLAG-2', Finding: 'V-FINDING', Priority: '2', ID: 'awkward-desk', Organization: 'example-org', Version: '7',
    };
    for (const [label, value] of Object.entries(expected)) expect(valueOf(label, main), label).toBe(value);
    expect(screen.getByText('2 credentials are linked.')).toBeTruthy();
  });
  test('empty lists, zero and empty text are not "Not recorded"', async () => {
    open('/connections/old-desk');
    await heading('=1+1 to Desk');
    for (const [label, value] of [['Data', 'None'], ['Flags', 'None'], ['Priority', '0 (no priority)'], ['Finding', 'Recorded as empty'], ['Owner', 'Not recorded'], ['Last used', 'No record']]) expect(valueOf(label!), label).toBe(value);
  });
  test('with no linked credentials says so, and still offers to show where one is kept', async () => {
    open('/connections/docs-reader');
    expect(await screen.findByText('No credentials are linked.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show password manager details' })).toBeTruthy();
  });
  test('comes from the map at once, and says when the reports of sources are missing', async () => {
    const { server, user } = open('/connections/docs-reader', { '/api/record/connection/docs-reader': unreachable });
    await heading('Docs to =1+1');
    expect(await screen.findByText("What sources reported and the number of credentials didn't load.")).toBeTruthy();
    expect(valueOf('Access level')).toBe('Can read data');
    server.answers = {};
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/^demo-pull reported/)).toBeTruthy();
  });
  test('that is archived is marked, and names its archived ends', async () => {
    const [current, old] = [structuredClone(mapAnswer()), mapAnswer(1)];
    old.systems.push({ ...current.systems.find((s) => s.id === 'docs')!, archived: 1 });
    old.connections.push({ ...connection('docs-reader'), archived: 1 });
    current.systems = current.systems.filter((s) => s.id !== 'docs');
    current.connections = current.connections.filter((c) => c.id !== 'docs-reader');
    open('/connections/docs-reader', {
      '/api/map': () => json(current), '/api/archived': () => json(old), '/api/record/connection/docs-reader': () => json({ record: old.connections[0], credentialCount: 0, observations: [] }),
    });
    await heading('Docs to =1+1');
    expect(screen.getByText('This connection is archived.')).toBeTruthy();
    await waitFor(() => expect(valueOf('From')).toBe('DocsArchived'));
  });
});

describe('the sheet with a connection', () => {
  const openSheet = async () => {
    const page = open('/vendors/parentco');
    await heading('ParentCo');
    const link = screen.getByRole('link', { name: 'Docs to =1+1' });
    link.focus();
    await page.user.keyboard('{Enter}');
    return { ...page, link, sheet: await screen.findByRole('dialog', { name: 'Docs to =1+1' }) };
  };
  test('opens over the page, has the same details, and only the ID is in the address', async () => {
    const { sheet, address } = await openSheet();
    expect(within(sheet).getByRole('region', { name: 'How to turn it off' })).toBeTruthy();
    expect(await within(sheet).findByText(/^demo-pull reported/)).toBeTruthy();
    expect(address()).toBe('/vendors/parentco?connection=docs-reader');
    expect(within(sheet).getByRole('link', { name: 'Open as a page' }).getAttribute('href')).toBe('/connections/docs-reader');
    expect(sheet.contains(document.activeElement), 'focus is in the sheet').toBe(true);
  });
  test.each([
    ['Escape', async ({ user }) => user.keyboard('{Escape}')], ['its button', async ({ user }) => user.click(screen.getByRole('button', { name: 'Close' }))],
    ['Back', async ({ history }) => { act(() => history.back()); }],
  ] as [string, (page: Awaited<ReturnType<typeof openSheet>>) => Promise<void>][])('%s closes it, and focus returns to the link', async (_, close) => {
    const page = await openSheet();
    await close(page);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(page.link));
    expect(page.address()).toBe('/vendors/parentco');
    expect(page.history.canGoBack(), 'closing leaves no extra step for Back').toBe(false);
  });
  test('opened by its address, it closes to the page, with focus on the content', async () => {
    const { user, address } = open('/vendors/parentco?connection=docs-reader');
    await screen.findByRole('dialog', { name: 'Docs to =1+1' });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(address()).toBe('/vendors/parentco');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('main')));
  });
  test('with an unknown ID says so', async () => {
    open('/vendors/parentco?connection=nope');
    expect(await within(await screen.findByRole('dialog')).findByText('There is no connection with this ID.')).toBeTruthy();
  });
});

describe('breach lookup', () => {
  test('puts how to turn a connection off first, and counts what matched', async () => {
    const page = open('/lookup');
    await ask(page, 'parentco');
    expect((await result()).textContent).toBe('1 vendor, 0 systems and 3 connections match “parentco”.');
    const hit = screen.getByRole('region', { name: 'ParentCo' });
    const cards = within(hit).getAllByRole('article');
    expect(cards).toHaveLength(3);
    for (const [i, card] of cards.entries()) {
      expect(card.querySelector('dt')!.textContent, `card ${i + 1}`).toBe('How to turn it off');
      expect(valueOf('How to turn it off', card), `card ${i + 1}`).toBe('Remove the key.');
    }
    expect(cards[0]!.textContent, 'highest access first').toContain('Full or admin');
    expect(cards[2]!.textContent, 'what is off comes last').toContain('Disabled');
  });
  test('sends the text in the body, and keeps it out of the address and the title', async () => {
    const page = open('/lookup');
    await ask(page, 'parentco');
    await result();
    expect(page.server.requests.filter((r) => r.path === '/api/lookup')).toEqual([{ method: 'POST', path: '/api/lookup', body: { q: 'parentco' } }]);
    expect(page.address()).toBe('/lookup');
    expect(document.title).toBe('Breach lookup · ReachMap');
  });
  test('a connection in two results counts once', async () => {
    const page = open('/lookup', { '/api/lookup': () => json({ hits: [...PARENTCO.hits, { title: 'Desk', end: { entity: 'system', id: 'desk', archived: 0 }, connections: [connection('old-desk')], archivedConnections: 0, matchingSystems: [] }], archived: [], reports: [] }) });
    await ask(page, 'x');
    expect((await result()).textContent).toBe('1 vendor, 1 system and 3 connections match “x”.');
  });
  test('without a match says what was searched and what to try', async () => {
    const page = open('/lookup', { '/api/lookup': () => json({ hits: [], archived: [], reports: [] }) });
    await ask(page, 'zzz');
    expect((await result()).textContent).toBe('No vendor or system matches “zzz”.');
    expect(screen.getByText('The names and IDs of all vendors and systems were searched, archived ones too. Try a shorter word.')).toBeTruthy();
  });
  test.each<[string, Answer]>([['a server error', broken], ['no network', unreachable], ['an ended sign-in', redirected]])('%s never looks like "no match"', async (_, answer) => {
    const page = open('/lookup');
    await screen.findByText(COLLECTED);
    page.server.answers['/api/lookup'] = answer;
    await ask(page, 'parentco');
    expect(await screen.findByText("The search didn't finish, so there may be matches.")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/No vendor or system matches/);
    page.server.answers = {};
    await page.user.click(within(screen.getByRole('main')).getByRole('button', { name: 'Try again' }));
    expect((await result()).textContent).toContain('3 connections match');
  });
  const NO_MATCH: Answer = () => json({ hits: [], archived: [], reports: [] });
  const OLD = /^Old result, found \d{1,2} \w{3} \d{4}, \d\d:\d\d E[SD]T: 1 vendor, 0 systems and 3 connections match “parentco”\.$/;
  const AGAIN: [string, Answer][] = [['hangs', never], ['fails', broken], ['finds the sign-in ended', redirected]];
  const searchAgain = async (first: Answer, then: Answer) => {
    const page = open('/lookup', { '/api/lookup': first });
    await ask(page, 'parentco');
    await result();
    page.server.answers['/api/lookup'] = then;
    await page.user.click(screen.getByRole('button', { name: 'Search' }));
    if (then === never) expect(await screen.findByText('Searching for “parentco”…'), 'searching').toBeTruthy();
    else expect(await within(screen.getByRole('main')).findByText(/^The search didn't finish, so there may be /), 'did not finish').toBeTruthy();
    if (then === redirected) expect((await screen.findByRole('alert')).textContent, 'how old').toMatch(/This page shows what was loaded at \d/);
    return page;
  };
  test.each(AGAIN)('after "no match", a repeated search that %s takes that answer away', async (_, then) => {
    const page = await searchAgain(NO_MATCH, then);
    expect(document.body.textContent).not.toMatch(/No (current )?vendor or system matches|were searched|^Searched/);
    page.server.answers['/api/lookup'] = NO_MATCH;
    await page.user.click(screen.getByRole('button', { name: 'Search' }));
    expect((await result()).textContent, 'a new answer').toBe('No vendor or system matches “parentco”.');
  });
  test.each(AGAIN)('after hits, a repeated search that %s keeps them, marked as old', async (_, then) => {
    const page = await searchAgain(() => json(PARENTCO), then);
    expect(screen.getByText(OLD)).toBeTruthy();
    expect(screen.getByRole('region', { name: 'ParentCo' })).toBeTruthy();
    expect(screen.getByRole('status', { name: 'Result' }).textContent, 'not given as the answer').not.toContain('match');
    page.server.answers['/api/lookup'] = () => json(PARENTCO);
    await page.user.click(screen.getByRole('button', { name: 'Search' }));
    expect((await result()).textContent, 'a new answer').toContain('3 connections match');
    expect(screen.queryByText(OLD)).toBeNull();
  });
  test('names the matching systems of a vendor, counts them, and marks an archived one', async () => {
    const matchingSystems = [{ id: 'desk', name: 'Parent Desk', archived: 0 as const }, { id: 'old', name: 'Parent Old', archived: 1 as const }];
    const page = open('/lookup', { '/api/lookup': () => json({ hits: [{ ...PARENTCO.hits[0]!, matchingSystems }], archived: [], reports: [] }) });
    await ask(page, 'parent');
    expect((await result()).textContent).toBe('1 vendor, 2 systems and 3 connections match “parent”.');
    const list = within(screen.getByRole('region', { name: 'ParentCo' })).getByRole('list', { name: 'Its systems that match' });
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Parent Desk', 'Parent OldArchived']);
    expect(within(list).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/systems/desk', '/systems/old']);
  });
  test('while a search runs, the page says so and the last result is gone', async () => {
    const page = open('/lookup');
    await ask(page, 'parentco');
    await result();
    page.server.answers['/api/lookup'] = never;
    await ask(page, 'other');
    expect(await screen.findByText('Searching for “other”…')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'ParentCo' })).toBeNull();
    expect(document.body.textContent).not.toMatch(/No vendor or system matches/);
  });
  test('a result stays while the next text is typed, and says what it is for', async () => {
    const page = open('/lookup');
    await ask(page, 'parentco');
    await result();
    await page.user.type(await search(), 'xyz');
    expect((await result()).textContent).toContain('match “parentco”.');
  });
  test('archived matches without connections are named', async () => {
    const page = open('/lookup', { '/api/lookup': () => json({ hits: [], archived: [{ title: 'Gone Ltd', end: { entity: 'vendor', id: 'gone', archived: 1 }, archivedConnections: 1 }, { title: 'Shelf', end: { entity: 'system', id: 'shelf', archived: 1 }, archivedConnections: 0 }], reports: [] }) });
    await ask(page, 'gone');
    expect((await result()).textContent).toBe('No current vendor or system matches “gone”.');
    const region = within(screen.getByRole('region', { name: '2 archived matches without current connections' }));
    expect(region.getAllByRole('listitem').map((item) => item.textContent)).toEqual([expect.stringContaining('1 archived connection is not listed here.'), expect.not.stringContaining('not listed')]);
    expect(region.getByRole('link', { name: 'Gone Ltd' }).getAttribute('href')).toBe('/vendors/gone');
  });
  test('says when a match is archived, and how many of its connections are', async () => {
    const page = open('/lookup', { '/api/lookup': () => json({ hits: [{ ...PARENTCO.hits[0]!, end: { ...PARENTCO.hits[0]!.end, archived: 1 }, archivedConnections: 2 }], archived: [], reports: [] }) });
    await ask(page, 'parentco');
    const hit = await screen.findByRole('region', { name: 'ParentCo' });
    expect(within(hit).getByText('Archived')).toBeTruthy();
    expect(hit.textContent).toContain('2 archived connections are not listed here.');
  });
  test('a match without connections says so', async () => {
    const page = open('/lookup', { '/api/lookup': () => json({ hits: [{ ...PARENTCO.hits[0]!, connections: [] }], archived: [], reports: [] }) });
    await ask(page, 'parentco');
    expect(within(await screen.findByRole('region', { name: 'ParentCo' })).getByText('No current connections are recorded.')).toBeTruthy();
  });
  test('steps that are not recorded stand out as missing', async () => {
    const page = open('/lookup', { '/api/lookup': () => json({ hits: [{ ...PARENTCO.hits[0]!, connections: [{ ...connection('docs-reader'), turnOff: null }] }], archived: [], reports: [] }) });
    await ask(page, 'parentco');
    expect(valueOf('How to turn it off', await screen.findByRole('article'))).toBe('Not recorded');
  });
  test('an empty search asks for a name and sends nothing', async () => {
    const page = open('/lookup');
    await ask(page, '   ');
    expect(await screen.findByText('Enter part of a name.')).toBeTruthy();
    expect((await search()).getAttribute('aria-invalid')).toBe('true');
    expect(page.server.requests.map((r) => r.path)).not.toContain('/api/lookup');
  });
  test('works when the map did not load, with IDs in place of names', async () => {
    const page = open('/lookup', { '/api/map': broken });
    await ask(page, 'parentco');
    const cards = within(await screen.findByRole('region', { name: 'ParentCo' })).getAllByRole('article');
    expect(cards[2]!.textContent).toContain('docs');
    expect(await screen.findByText("The collection date didn't load")).toBeTruthy();
    expect(screen.getByText("The map didn't load, so IDs are shown in place of some names.")).toBeTruthy();
  });
  test('the text and the result are still there on the way back from a vendor', async () => {
    const page = open('/lookup');
    await ask(page, 'parentco');
    await page.user.click(within(await screen.findByRole('region', { name: 'ParentCo' })).getAllByRole('link', { name: 'ParentCo' })[0]!);
    await heading('ParentCo');
    act(() => page.history.back());
    await heading('Breach lookup');
    expect((await search() as HTMLInputElement).value).toBe('parentco');
    expect((await result()).textContent).toContain('match “parentco”.');
  });
  test('a long result starts with 200 connections, and all of them print', async () => {
    const connections = Array.from({ length: 450 }, (_, i) => ({ ...connection('docs-reader'), id: `c-${i}`, name: `C ${i}` }));
    // A search by role takes seconds here: the flowchart has all 450.
    const cards = () => document.querySelectorAll('article');
    const page = open('/lookup', { '/api/lookup': () => json({ hits: [{ ...PARENTCO.hits[0]!, connections }], archived: [], reports: [] }) });
    await ask(page, 'parentco');
    expect((await result()).textContent).toContain('450 connections');
    expect(await screen.findByText('Showing 200 of 450')).toBeTruthy();
    expect(cards()).toHaveLength(200);
    act(() => { window.dispatchEvent(new Event('beforeprint')); });
    expect(cards()).toHaveLength(450);
  }, 15_000);
  test('the date of the search is there for the printed page', async () => {
    const page = open('/lookup');
    await ask(page, 'parentco');
    await result();
    expect(screen.getByText(/^Searched \d{1,2} \w{3} \d{4}, \d\d:\d\d E[SD]T$/)).toBeTruthy();
  });
});
