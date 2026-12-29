import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import type { PersonRole } from '../../src/shared/roles.ts';
import { PERSON, heading, mapAnswer, open, returnToTab } from './open.tsx';

// What each role finds on the pages. test/roles.test.ts tests what the server refuses.

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const openAs = (role: PersonRole, path: string) => open(path, { '/api/me': () => json({ ...PERSON, role }) });
const pages = () => within(screen.getByRole('navigation', { name: 'Pages' })).getAllByRole('link').map((link) => link.textContent);

const READ = ['Vendors', 'Systems', 'Map'];
const ALL = ['Vendors', 'Top vendors', 'Clients’ data', 'Systems', 'Map', 'Breach lookup', 'To fill in', 'Export'];

describe('the list of pages', () => {
  test.each<[PersonRole, string[], string | null]>([
    ['limited', READ, 'Your role: Limited read-only'],
    ['reader', ALL.filter((page) => page !== 'To fill in' && page !== 'Export'), 'Your role: Read-only'],
    ['incident', ALL.filter((page) => page !== 'To fill in'), 'Your role: Incident response'],
    ['admin', ALL, null],
  ])('for %s', async (role, names, text) => {
    openAs(role, '/');
    await heading('Vendors');
    await waitFor(() => expect(pages()).toEqual(names));
    if (text) expect(await screen.findByText(text)).toBeTruthy();
    else expect(screen.queryByText(/^Your role:/)).toBeNull();
  });
});

describe('the address of a page that a role may not use', () => {
  test.each<[PersonRole, string]>([
    ['limited', '/lookup'], ['limited', '/lookup/'], ['limited', '/top'], ['limited', '/clients'], ['limited', '/export'], ['limited', '/print'], ['limited', '/fill-in'],
    ['reader', '/export'], ['reader', '/print'], ['reader', '/fill-in'], ['incident', '/fill-in'],
  ])('%s at %s', async (role, path) => {
    openAs(role, path);
    expect(await heading("Your role can't open this page")).toBeTruthy();
  });
  test.each<[PersonRole, string, string]>([['reader', '/lookup', 'Breach lookup'], ['incident', '/export', 'Export'], ['limited', '/map', 'Map']])('%s can open %s', async (role, path, name) => {
    openAs(role, path);
    expect(await heading(name)).toBeTruthy();
  });
});

describe('a connection', () => {
  const PATH = '/connections/awkward-desk';
  const shows = () => ({
    edit: screen.queryAllByRole('button', { name: /^(Edit|Archive|Add)/ }).length > 0,
    history: screen.queryByRole('heading', { name: 'History' }) !== null,
    findings: screen.queryByRole('heading', { name: 'Findings' }) !== null,
    secrets: screen.queryByRole('button', { name: 'Show password manager details' }) !== null,
  });
  test.each<[PersonRole, ReturnType<typeof shows>]>([
    ['limited', { edit: false, history: false, findings: false, secrets: false }],
    ['reader', { edit: false, history: true, findings: false, secrets: false }],
    ['incident', { edit: false, history: true, findings: true, secrets: true }],
    ['admin', { edit: true, history: true, findings: true, secrets: true }],
  ])('for %s', async (role, expected) => {
    const { server } = openAs(role, PATH);
    await screen.findByRole('heading', { name: 'Credentials' });
    if (role !== 'admin') await screen.findByText(/^Your role:/);
    await waitFor(() => expect(shows()).toEqual(expected));
    if (!expected.history) expect(server.requests.some(({ path }) => path.startsWith('/api/history/'))).toBe(false);
  });
  test('nothing extra shows while the role is not known', async () => {
    open(PATH, { '/api/me': () => new Promise<Response>(() => {}) as never });
    await screen.findByRole('heading', { name: 'Credentials' });
    expect(shows()).toEqual({ edit: false, history: false, findings: false, secrets: false });
  });
});

// By what is on the page and not by a list of what must be missing, so that a new button to change something fails here.
describe('every button on a page of records only shows something', () => {
  const SHOWS = /^(Show|Hide|Zoom|Fit|Reset|Close|Sort|Print|Explain|What|Legend|Move|Top \d|Clear|Choose)/;
  test.each((['limited', 'reader', 'incident'] as const).flatMap((role) => ['/vendors/parentco', '/systems/desk', '/connections/docs-reader', '/connections/awkward-desk', '/', '/systems'].map((path) => [role, path] as const)))('%s at %s', async (role, path) => {
    openAs(role, path);
    await screen.findByText(/^Your role:/);
    await waitFor(() => expect(screen.queryAllByText(/^Loading/)).toEqual([]));
    // A box or a line in a chart opens its details, and a column heading sorts.
    const names = screen.queryAllByRole('button').filter((button) => !button.closest('.react-flow, th')).map((button) => (button.getAttribute('aria-label') ?? button.textContent)!.trim());
    expect(names.filter((name) => !SHOWS.test(name))).toEqual([]);
  });
  test('an administrator has others there', async () => {
    openAs('admin', '/connections/docs-reader');
    expect(await screen.findByRole('button', { name: 'Use this value' })).toBeTruthy();
  });
});

test('a connection over the page has no link to edit it for someone who can only read', async () => {
  openAs('reader', '/vendors/parentco?connection=awkward-desk');
  const sheet = await screen.findByRole('dialog');
  await screen.findByText('Your role: Read-only');
  expect(await within(sheet).findByRole('link', { name: 'Open as a page' })).toBeTruthy();
  expect(within(sheet).queryByRole('link', { name: 'Edit' })).toBeNull();
});

test('a lower role takes away what was loaded before', async () => {
  const page = openAs('admin', '/connections/awkward-desk');
  await screen.findByRole('heading', { name: 'Findings' });
  const before = page.server.requests.filter(({ path }) => path === '/api/map').length;
  page.server.answers['/api/me'] = () => json({ ...PERSON, role: 'limited' });
  page.server.answers['/api/map'] = () => json(mapAnswer());
  returnToTab();
  await screen.findByText('Your role: Limited read-only');
  await waitFor(() => expect(page.server.requests.filter(({ path }) => path === '/api/map').length).toBeGreaterThan(before));
  expect(screen.queryByRole('heading', { name: 'Findings' })).toBeNull();
});
