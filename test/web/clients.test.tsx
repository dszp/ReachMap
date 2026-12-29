import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import type { MapAnswer } from '../../src/shared/api.ts';
import { FACTS_OF } from '../fixture.ts';
import { json, open } from './open.tsx';
import { topMap } from './top-map.ts';

/**
 * Alpha keeps clients' passwords and can change data in Beta Desk, which has tickets of clients. Beta has that desk. Gamma keeps only
 * our own data. Nothing about Delta is known. Twelve more only say no. Old is not in use, and still has a copy.
 */
function clientsMap(): MapAnswer {
  const map = topMap();
  const [vendor, item, link] = [map.vendors[0]!, map.dataItems[0]!, map.connections[0]!];
  const data = (id: string, more: Partial<typeof item>) => ({ ...item, id, ...more });
  return {
    ...map, connections: [link],
    vendors: [
      ...map.vendors.map((one) => (one.id === 'delta' ? { ...one, holdsData: 'unknown' as const, holdsEvidence: null } : one)),
      ...Array.from({ length: 12 }, (_, i) => ({ ...vendor, ...FACTS_OF.internal, id: `no-${i}`, name: `Nothing ${i + 10}` })), { ...vendor, ...FACTS_OF.unused, id: 'old', name: 'Old' },
    ],
    dataItems: [
      data('a', { about: 'clients' }), data('b', { vendorId: null, systemId: 'beta-desk', dataType: 'Tickets', sensitivity: 'confidential', about: 'both' }),
      data('c', { vendorId: 'gamma', dataType: 'Payroll', about: 'us' }), data('d', { vendorId: 'old', dataType: 'Contacts', about: 'clients' }),
    ],
  };
}
const show = (path = '/clients', map = clientsMap()) => open(path, { '/api/map': () => json(map) });
const group = (name: string) => screen.getByRole('region', { name: new RegExp(`^${name}`) });
const row = (name: string, text: RegExp) => within(group(name)).getByRole('button', { name: text });
const BOTH = 'Internal and sold to clients';
const totals = () => within(screen.getByText('Recorded as no', { selector: 'dt' }).closest('dl')!).getAllByRole('definition').map((one) => one.textContent).filter(Boolean).map(Number);

describe('Clients’ data', () => {
  test('counts each vendor once, and leaves out what is not in use', async () => {
    show();
    await screen.findByRole('region', { name: new RegExp(`^${BOTH}`) });
    expect(totals()).toEqual([2, 0, 1, 1, 12, 16]);
    expect(row(BOTH, /^Keeps a copy, and can change it elsewhere ?1$/)).toBeTruthy();
    expect(row(BOTH, /^Keeps only our own data ?1$/)).toBeTruthy();
    expect(within(group('Sold to clients')).queryAllByRole('button'), 'an empty row has nothing to list').toEqual([]);
    expect(screen.getByText('1 vendor marked as not in use still keeps or can reach clients’ data. Check what is left to delete or turn off.')).toBeTruthy();
    expect(within(screen.getByRole('list', { name: 'Not in use, with clients’ data' })).getByRole('link', { name: 'Old' })).toBeTruthy();
  });
  test('a row lists what each vendor keeps and where it can change it, and a second click closes it', async () => {
    const page = show();
    await screen.findByRole('region', { name: new RegExp(`^${BOTH}`) });
    await page.user.click(row(BOTH, /can change it elsewhere/));
    const list = await screen.findByRole('list', { name: `${BOTH}: keeps a copy, and can change it elsewhere` });
    expect(within(list).getByRole('link', { name: 'Alpha' })).toBeTruthy();
    expect(list.textContent).toContain('Keeps Passwords. Most sensitive: restricted.');
    expect(list.textContent).toContain('Can change it in Beta Desk');
    await page.user.click(row(BOTH, /can change it elsewhere/));
    await waitFor(() => expect(row(BOTH, /can change it elsewhere/).getAttribute('aria-expanded')).toBe('false'));
  });
  test('a row in the address is open, shows ten vendors first, and all of them on paper', async () => {
    show('/clients?row=internal.none');
    const list = await screen.findByRole('list', { name: 'Internal: recorded as no' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(10);
    expect(within(list).getAllByText('Keeps no copy, recorded')).toHaveLength(10);
    expect(screen.getByRole('button', { name: 'Show 2 more vendors' })).toBeTruthy();
    act(() => { window.dispatchEvent(new Event('beforeprint')); });
    expect(within(list).getAllByRole('listitem')).toHaveLength(12);
  });
  test('what is not confirmed says so, and leads to the questions about that vendor', async () => {
    const page = show('/clients?row=both.open');
    const list = await screen.findByRole('list', { name: `${BOTH}: not confirmed` });
    expect(list.textContent).toContain('Copy: not confirmed');
    expect(list.textContent).not.toContain('Keeps no copy');
    await page.user.click(within(list).getByRole('link', { name: 'Questions about Delta' }));
    expect(((await screen.findByLabelText('Vendor')) as HTMLSelectElement).value).toBe('delta');
  });
  test('a filter keeps what has no recorded kind under Not confirmed, and says what it cannot tell', async () => {
    const page = show();
    await page.user.selectOptions(await screen.findByLabelText('Kind of data'), 'Tickets');
    expect(totals()).toEqual([1, 1, 1, 1, 12, 16]);
    expect(row(BOTH, /^Not confirmed ?1$/)).toBeTruthy();
    expect(row(BOTH, /^Keeps only other data ?1$/)).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Not in use, with clients’ data' }).textContent, 'a filter never hides this').toContain('Keeps Contacts.');
    expect(screen.getByText('Only “Tickets” counts. A vendor with no recorded kind of data stays under “Not confirmed”. The same data can also be recorded under another name.')).toBeTruthy();
    expect([...screen.getByLabelText<HTMLSelectElement>('Kind of data').options].map(({ text }) => text), 'our own payroll is not one').toEqual(['All kinds', 'Contacts', 'Passwords', 'Tickets']);
  });
});
