import { describe, expect, test } from 'vitest';
import { type Reach, type ReachData, actsText, reachesOf, targetsOf } from '../src/shared/reach.ts';
import { NOT_ANSWERED } from './fixture.ts';

type Connection = ReachData['connections'][number] & { lastUsed: string | null };
/** From the vendor "app" to the system "desk", unless something else is given. */
const link = (more: Partial<Connection> = {}): Connection => ({ id: 'c', vendorId: 'app', fromVendorId: 'app', fromSystemId: null, toVendorId: null, toSystemId: 'desk', accessLevel: 'read', accessBy: 'from', status: 'enabled', lastUsed: null, ...more });
const data = (more: Partial<ReachData> = {}): ReachData => ({
  vendors: [{ id: 'app', ...NOT_ANSWERED }, { id: 'owner', ...NOT_ANSWERED }], systems: [{ id: 'desk', vendorId: 'owner', ...NOT_ANSWERED }], connections: [], dataItems: [], ...more,
});
const reach = (more: Partial<ReachData>, id = 'app', doubted: string[] = []) => reachesOf(data(more), new Set(doubted))('vendor', id);
const UNKNOWN: Reach = { connected: 'unknown', holds: 'unknown', access: 'unknown' };

describe('the three facts', () => {
  test('nothing recorded is unknown, and never a no', () => {
    expect(reach({})).toEqual(UNKNOWN);
    expect(reachesOf(data(), new Set())('system', 'desk')).toEqual(UNKNOWN);
    expect(reach({}, 'not-loaded')).toEqual(UNKNOWN);
  });
  test('a no is only what someone recorded', () => {
    expect(reach({ vendors: [{ id: 'app', isConnected: 'no', holdsData: 'no', canAccess: 'no' }] })).toEqual({ connected: 'no', holds: 'no', access: 'no' });
  });
  test.each<[string, Connection[], Reach['connected'], Reach['access']]>([
    ['one that reads', [link()], 'yes', 'read'], ['one that changes', [link({ accessLevel: 'user-write' })], 'yes', 'change'], ['sign-in only', [link({ accessLevel: 'sign-in' })], 'sign-in', 'none'],
    ['unknown rights', [link({ accessLevel: 'unknown' })], 'yes', 'unknown'], ['one that reads, and unknown rights', [link(), link({ id: 'd', accessLevel: 'unknown' })], 'yes', 'read-more'],
    ['disabled', [link({ accessLevel: 'admin', status: 'disabled' })], 'off', 'off'], ['disabled beside one that reads', [link({ accessLevel: 'admin', status: 'disabled' }), link({ id: 'd' })], 'yes', 'read'],
    ['the other end has the access', [link({ accessBy: 'to' })], 'yes', 'unknown'], ['nobody knows which end has it', [link({ accessBy: 'unknown', accessLevel: 'admin' })], 'yes', 'unknown'], ['both ends have it', [link({ accessBy: 'both' })], 'yes', 'read'],
  ])('%s', (_, connections, connected, access) => {
    expect(reach({ connections })).toEqual({ connected, holds: 'unknown', access });
  });
  test('a connection to a system counts for its vendor, which has no access by it', () => {
    expect(reach({ connections: [link({ accessLevel: 'admin' })] }, 'owner')).toEqual({ connected: 'yes', holds: 'unknown', access: 'unknown' });
  });
  test('a disabled connection that a source calls enabled counts', () => {
    expect(reach({ connections: [link({ accessLevel: 'admin', status: 'disabled' })] }, 'app', ['c'])).toMatchObject({ connected: 'yes', access: 'change' });
  });
  test('data in a system is held by its vendor too, and a recorded no does not hide it', () => {
    const held = { vendors: [{ id: 'owner', ...NOT_ANSWERED, holdsData: 'no' as const }], dataItems: [{ vendorId: null, systemId: 'desk' }] };
    expect(reach(held, 'owner').holds).toBe('yes');
    expect(reachesOf(data(held), new Set())('system', 'desk').holds).toBe('yes');
    expect(reach(held).holds, 'another vendor').toBe('unknown');
  });
  test('a yes for a system is one for its vendor, and a no is not', () => {
    const answered = (value: 'yes' | 'no') => reach({ systems: [{ id: 'desk', vendorId: 'owner', ...NOT_ANSWERED, holdsData: value }] }, 'owner').holds;
    expect([answered('yes'), answered('no')]).toEqual(['yes', 'unknown']);
  });
});

test('what a vendor can access is listed once for each target, with the latest use', () => {
  const connections = [link({ lastUsed: '2026-01-01' }), link({ id: 'd', lastUsed: '2026-02-01' }), link({ id: 'e', accessLevel: 'admin', status: 'disabled' }), link({ id: 'f', accessBy: 'to' })];
  expect([...targetsOf(connections, 'vendor', 'app', new Map([['desk', 'owner']]), new Set())]).toEqual([['read', [{ kind: 'system', id: 'desk', lastUsed: '2026-02-01' }]]]);
});
test('who can act is said by name, whichever way data moves', () => {
  expect(actsText({ accessBy: 'from', accessLevel: 'write' }, 'App', 'Desk')).toBe('App can change data in Desk.');
  expect(actsText({ accessBy: 'to', accessLevel: 'read' }, 'App', 'Desk')).toBe('Desk can read data in App.');
  expect(actsText({ accessBy: 'unknown', accessLevel: 'read' }, 'App', 'Desk')).toBe('Nobody has confirmed whether App or Desk has the access.');
});
