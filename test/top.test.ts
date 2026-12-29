import { describe, expect, test } from 'vitest';
import type { OrdinaryRow } from '../src/shared/model.ts';
import { reachesOf } from '../src/shared/reach.ts';
import { doubtedStatus } from '../src/shared/reported.ts';
import { FACT_KEYS, type FactKey, MOST, RULE, type Ranked, rankOfAll, relationsOf, topOf, usersOfSystems } from '../src/shared/top.ts';
import { FACTS_OF, NO_EVIDENCE } from './fixture.ts';

// The order of the top vendors: what gives points, what only could, and what someone decided about a place.

type Vendor = OrdinaryRow<'vendor'>;
type System = OrdinaryRow<'system'>;
type Connection = OrdinaryRow<'connection'>;
type Item = OrdinaryRow<'data_item'>;
/** Nothing is open: we use it, it holds nothing and reaches nothing. */
const CLOSED = { ...FACTS_OF.internal, holdsData: 'no', canAccess: 'no', isConnected: 'no' } as const;
const vendor = (id: string, more: Partial<Vendor> = {}): Vendor => ({ ...NO_EVIDENCE, ...CLOSED, id, name: id, category: null, website: null, statusPages: [], securityPage: null, securityContact: null, supportContact: null, version: 1, archived: 0, ...more }) as Vendor;
const system = (id: string, vendorId: string | null, more: Partial<System> = {}): System => ({ id, name: id, vendorId, notes: null, isConnected: 'unknown', connectedEvidence: null, holdsData: 'unknown', holdsEvidence: null, canAccess: 'unknown', accessEvidence: null, version: 1, archived: 0, ...more }) as System;
let n = 0;
/** `from` and `to` are vendors, or systems with a "#" before the ID. The "from" end has the access. */
const link = (from: string, to: string, accessLevel: Connection['accessLevel'], more: Partial<Connection> = {}): Connection => {
  n += 1;
  const end = (text: string) => (text.startsWith('#') ? [null, text.slice(1)] : [text, null]);
  const [[fromVendorId, fromSystemId], [toVendorId, toSystemId]] = [end(from), end(to)];
  return { id: `c${n}`, name: `c${n}`, vendorId: from, fromVendorId, fromSystemId, toVendorId, toSystemId, accessLevel, accessBy: 'from', status: 'enabled', flow: 'forward', ...more } as Connection;
};
const item = (vendorId: string, sensitivity: Item['sensitivity'], more: Partial<Item> = {}): Item => ({ id: `i${n += 1}`, vendorId, systemId: null, dataType: sensitivity, sensitivity, about: 'us', ...more }) as Item;
type Report = { entity: string; entityId: string; field: string; value: string | null };
type World = { vendors: Vendor[]; systems?: System[]; connections?: Connection[]; dataItems?: Item[]; reports?: Report[] };
const rank = ({ vendors, systems = [], connections = [], dataItems = [], reports = [] }: World) => {
  const ownerOf = new Map(systems.map((s) => [s.id!, s.vendorId]));
  return rankOfAll({ vendors, systems, connections, dataItems, reports, ownerOf, reachOf: reachesOf({ vendors, systems, connections, dataItems }, doubtedStatus(reports)) });
};
const factOf = (world: World, key: FactKey, id = 'a') => { const { points, most, open } = rank(world).find((one) => one.vendor.id === id)!.facts[key]; return [points, most, ...open]; };
const others = (count: number) => Array.from({ length: count }, (_, i) => vendor(`o${i}`));
const about = (field: string, value: string | null, entityId = 'a', entity = 'vendor'): Report => ({ entity, entityId, field, value });

test('each of the four facts counts the same: 3 points at most, 12 in all', () => {
  expect(FACT_KEYS).toHaveLength(4);
  expect(MOST).toBe(12);
  expect(RULE).toEqual({
    data: { name: 'The most sensitive data it holds', three: 'Restricted', two: 'Confidential', one: 'Internal' },
    access: { name: 'The most it can do elsewhere', three: 'Full or admin', two: 'Can change data', one: 'Can read data' },
    users: { name: 'How many vendors have access to it', three: '10 or more', two: '3 to 9', one: '1 or 2' },
    affected: { name: 'Who is affected', three: 'We use it, and clients have it from us or on their own', two: 'Only clients', one: 'Only us' },
  });
});

describe('the most sensitive data it holds', () => {
  test.each([['restricted', 3], ['confidential', 2], ['internal', 1], ['public', 0]] as const)('%s: %i', (sensitivity, points) => expect(factOf({ vendors: [vendor('a')], dataItems: [item('a', sensitivity)] }, 'data')).toEqual([points, points]));
  test('the highest counts, also that of its systems', () => {
    expect(factOf({ vendors: [vendor('a')], systems: [system('s', 'a')], dataItems: [item('a', 'internal'), { ...item('a', 'restricted'), vendorId: null, systemId: 's' }] }, 'data')).toEqual([3, 3]);
  });
  test('unknown gives nothing, and says what it could be', () => {
    expect(factOf({ vendors: [vendor('a')] }, 'data'), 'a recorded no').toEqual([0, 0]);
    expect(factOf({ vendors: [vendor('a', { holdsData: 'unknown' })] }, 'data')).toEqual([0, 3, 'whether it holds data']);
    expect(factOf({ vendors: [vendor('a', { holdsData: 'yes' })] }, 'data')).toEqual([0, 3, 'how sensitive its data is']);
  });
  test('a source that disagrees with a recorded no only raises what it could be', () => {
    const world = { vendors: [vendor('a')], reports: [about('holdsData', 'yes')] };
    expect(factOf(world, 'data')).toEqual([0, 3, 'whether it holds data']);
    expect(rank(world)[0]!.facts.data.isDisputed).toBe(true);
    expect(factOf({ ...world, reports: [about('holdsData', 'perhaps')] }, 'data'), 'not a value of the field').toEqual([0, 0]);
  });
});

describe('the most it can do elsewhere', () => {
  const access = (more: Partial<World> = {}) => factOf({ vendors: [vendor('a'), vendor('b')], ...more }, 'access');
  test.each([['admin', 3], ['write', 2], ['user-write', 2], ['read', 1], ['user-read', 1], ['sign-in', 0]] as const)('%s: %i', (level, points) => expect(access({ connections: [link('a', 'b', level)] })).toEqual([points, points]));
  test('the highest counts, and only where it has the access', () => {
    expect(access({ connections: [link('a', 'b', 'read'), link('a', 'b', 'write')] })).toEqual([2, 2]);
    expect(access({ connections: [link('a', 'b', 'admin', { accessBy: 'to' })] })).toEqual([0, 0]);
    expect(access({ connections: [link('b', 'a', 'admin', { accessBy: 'both' })] })).toEqual([3, 3]);
  });
  test('a recorded answer counts without a connection', () => {
    expect(access({ vendors: [vendor('a', { canAccess: 'change' })] })).toEqual([2, 2]);
    expect(access({ vendors: [vendor('a', { canAccess: 'read' })] })).toEqual([1, 1]);
    expect(access({ systems: [system('s', 'a', { canAccess: 'read' })] })).toEqual([1, 1]);
  });
  test('what nobody confirmed could be full access', () => {
    expect(access({ vendors: [vendor('a', { canAccess: 'unknown' })] })).toEqual([0, 3, 'what it can do elsewhere']);
    expect(access({ connections: [link('a', 'b', 'read'), link('a', 'b', 'unknown')] })).toEqual([1, 3, 'what some of its connections allow']);
    expect(access({ connections: [link('a', 'b', 'write', { accessBy: 'unknown' })] })[1], 'nor which end has the access').toBe(3);
  });
  test('a disabled connection gives nothing, unless a source says that it works: then it only could', () => {
    const connections = [link('a', 'b', 'admin', { id: 'x', status: 'disabled' })];
    expect(access({ connections })).toEqual([0, 0]);
    expect(access({ connections, reports: [about('status', 'enabled', 'x', 'connection')] })).toEqual([0, 3, 'what some of its connections allow']);
  });
  test('a source that reports more only raises what it could be, and one that reports less takes nothing away', () => {
    const connections = [link('a', 'b', 'write', { id: 'x' })];
    expect(access({ connections, reports: [about('accessLevel', 'admin', 'x', 'connection')] })).toEqual([2, 3, 'what some of its connections allow']);
    expect(access({ connections, reports: [about('accessLevel', 'read', 'x', 'connection')] })).toEqual([2, 2]);
    expect(access({ connections, reports: [about('status', 'disabled', 'x', 'connection')] })).toEqual([2, 2]);
    expect(access({ reports: [about('canAccess', 'change')] })).toEqual([0, 2, 'what some of its connections allow']);
  });
});

describe('how many vendors have access to it', () => {
  test.each([[0, 0], [1, 1], [2, 1], [3, 2], [9, 2], [10, 3], [12, 3]])('%i vendors: %i', (count, points) => {
    expect(factOf({ vendors: [vendor('a'), ...others(count)], connections: others(count).map(({ id }) => link(id!, 'a', 'read')) }, 'users')).toEqual([points, points]);
  });
  test('each vendor counts once, itself and a system without a vendor do not, nor does sign-in', () => {
    const world = {
      vendors: [vendor('a'), ...others(2)], systems: [system('mine', 'a'), system('free', null)],
      connections: [link('o0', 'a', 'read'), link('o0', '#mine', 'admin'), link('a', '#mine', 'admin'), link('#free', 'a', 'read'), link('o1', 'a', 'sign-in'), link('o1', 'a', 'read', { accessBy: 'to' }), link('o1', 'a', 'read', { status: 'disabled' })],
    };
    expect(rank(world).find((one) => one.vendor.id === 'a')!.users).toEqual(['o0']);
  });
  test('one that may have access could count', () => {
    const vendors = [vendor('a'), ...others(3)];
    const connections = [link('o0', 'a', 'read'), link('o1', 'a', 'unknown'), link('o2', 'a', 'read', { accessBy: 'unknown' })];
    expect(factOf({ vendors, connections }, 'users')).toEqual([1, 2, 'whether some vendors have access to it']);
  });
  test('without a recorded connection it is not confirmed, unless someone recorded that nothing connects', () => {
    const open = [0, 3, 'whether any vendor has access to it'];
    expect(factOf({ vendors: [vendor('a', { isConnected: 'unknown' })] }, 'users'), 'nobody has said').toEqual(open);
    expect(factOf({ vendors: [vendor('a', { isConnected: 'yes' })] }, 'users'), 'connected, but to what is not recorded').toEqual(open);
    expect(factOf({ vendors: [vendor('a')], reports: [about('isConnected', 'yes')] }, 'users'), 'a source says otherwise').toEqual(open);
    expect(factOf({ vendors: [vendor('a')] }, 'users'), 'nothing connects').toEqual([0, 0]);
    expect(factOf({ vendors: [vendor('a', { isConnected: 'unknown' }), vendor('b')], connections: [link('a', 'b', 'read')] }, 'users'), 'a connection is recorded').toEqual([0, 0]);
  });
});

describe('who is affected', () => {
  test.each([
    ['both', 3, 3], ['sold', 2, 2], ['clients', 2, 2], ['internal', 1, 1], ['unused', 0, 0], ['unknown', 0, 3],
  ] as const)('%s: %i, could be %i', (group, points, most) => expect(factOf({ vendors: [vendor('a', FACTS_OF[group])] }, 'affected').slice(0, 2)).toEqual([points, most]));
  test('says which answers are missing', () => {
    expect(factOf({ vendors: [vendor('a', FACTS_OF.unknown)] }, 'affected').slice(2)).toEqual(['whether we use it', 'whether we sell it', 'whether clients use it']);
    expect(factOf({ vendors: [vendor('a', { internal: 'yes', soldToClients: 'no', clientsUse: 'unknown' })] }, 'affected')).toEqual([1, 3, 'whether clients use it']);
    expect(factOf({ vendors: [vendor('a')], reports: [about('soldToClients', 'yes')] }, 'affected')).toEqual([1, 3, 'whether we sell it']);
  });
});

describe('the order', () => {
  const order = (world: World) => rank(world).map((one) => one.vendor.id);
  test('the same points: client data first, then more vendors with access, then the name', () => {
    const vendors = ['d', 'c', 'b', 'a'].map((id) => vendor(id)).concat(others(2).map((one) => ({ ...one, ...FACTS_OF.unused })));
    const dataItems = ['a', 'b', 'c'].map((id) => item(id, 'internal')).concat(item('d', 'internal', { about: 'both' }));
    const connections = [link('o0', 'a', 'read'), link('o0', 'b', 'read'), link('o1', 'b', 'read'), link('o0', 'c', 'read'), link('o0', 'd', 'read')];
    expect(order({ vendors, dataItems, connections }).slice(0, 4)).toEqual(['d', 'b', 'a', 'c']);
  });
  test('a place is a number of its own, whatever anyone decided', () => {
    const ranked = rank({ vendors: [vendor('a', { topCall: 'out' }), vendor('b', { topCall: 'top' }), vendor('c')], dataItems: [item('a', 'restricted'), item('c', 'internal')] });
    expect(ranked.map(({ vendor: { id }, place, points }) => [id, place, points])).toEqual([['a', 1, 4], ['c', 2, 2], ['b', 3, 1]]);
  });
});

describe('the list', () => {
  const ids = (list: Ranked[]) => list.map((one) => one.vendor.id);
  const DATA = [item('a', 'restricted'), item('b', 'confidential'), item('c', 'internal')];
  const VENDORS = [vendor('a'), vendor('b'), vendor('c'), vendor('d')];
  const called = (id: string, topCall: Vendor['topCall']) => VENDORS.map((one) => (one.id === id ? { ...one, topCall } : one));
  test('the points decide, and the rest is not listed', () => {
    const top = topOf(rank({ vendors: VENDORS, dataItems: DATA }), 2);
    expect([ids(top.list), top.keptOut, top.could, top.couldToo]).toEqual([['a', 'b'], [], [], 0]);
  });
  test('always at the top comes first and takes a place, and kept out gives one up. The points stay', () => {
    const pinned = topOf(rank({ vendors: called('d', 'top'), dataItems: DATA }), 2);
    expect(ids(pinned.list)).toEqual(['d', 'a']);
    expect(pinned.list[0]).toMatchObject({ points: 1, place: 4 });
    const kept = topOf(rank({ vendors: called('a', 'out'), dataItems: DATA }), 2);
    expect([ids(kept.list), ids(kept.keptOut)]).toEqual([['b', 'c'], ['a']]);
    expect(kept.keptOut[0]).toMatchObject({ points: 4, place: 1 });
  });
  test('more than fit at the top are all listed, and then nothing could pass them', () => {
    const top = topOf(rank({ vendors: VENDORS.map((one) => ({ ...one, topCall: 'top' as const, holdsData: 'unknown' as const })), dataItems: [] }), 2);
    expect([top.list.length, top.could.length]).toEqual([4, 0]);
  });
  test('what could pass the last place is listed: ours by name, the others by number', () => {
    const open = { holdsData: 'unknown' } as const;
    const vendors = [...VENDORS.slice(0, 2), vendor('ours', open), vendor('theirs', { ...FACTS_OF.clients, ...open }), vendor('no-more')];
    const top = topOf(rank({ vendors, dataItems: DATA.slice(0, 2) }), 2);
    expect([ids(top.list), ids(top.could), top.couldToo]).toEqual([['a', 'b'], ['ours'], 1]);
  });
  test('what could pass is in the order of the places now, not of what is unknown', () => {
    const vendors = [vendor('a'), vendor('blank', { ...FACTS_OF.internal, holdsData: 'unknown', canAccess: 'unknown', isConnected: 'unknown' }), vendor('close', { canAccess: 'unknown' })];
    const { could } = topOf(rank({ vendors, dataItems: [item('a', 'restricted'), item('close', 'confidential')] }), 1);
    expect(could.map((one) => [one.vendor.id, one.points, one.most])).toEqual([['close', 3, 6], ['blank', 1, 10]]);
  });
  test('the same points as the last place are enough only if the rest of the rule puts it first', () => {
    const vendors = [vendor('a'), vendor('b', { canAccess: 'unknown' }), vendor('z', { canAccess: 'unknown' })];
    const dataItems = [item('a', 'restricted'), item('b', 'internal', { about: 'clients' })];
    const two = topOf(rank({ vendors: [...vendors.slice(0, 1), vendor('b', { holdsData: 'no' }), vendors[2]!], dataItems: dataItems.slice(0, 1) }), 1);
    expect(ids(two.could), 'z has 1, and could be 4 like a, but a comes first by name').toEqual([]);
    expect(ids(topOf(rank({ vendors, dataItems }), 1).could), 'b could be 5').toEqual(['b']);
  });
});

describe('what is between two vendors', () => {
  const ownerOf = new Map<string, string | null>([['desk', 'b'], ['free', null]]);
  test('one line for a pair, with the highest level, and one entry for each end that has access', () => {
    const connections = [link('a', '#desk', 'read'), link('a', 'b', 'admin'), link('b', 'a', 'write', { flow: 'reverse' }), link('a', 'b', 'admin', { status: 'disabled' }), link('a', '#free', 'admin'), link('b', '#desk', 'admin')];
    const [relation, ...more] = relationsOf(connections, ownerOf, new Set());
    expect(more).toEqual([]);
    expect(relation).toMatchObject({ a: 'a', b: 'b', level: 'admin', toA: false, toB: true });
    expect(relation!.acts.map(({ connection, count }) => [connection.vendorId, connection.accessLevel, count])).toEqual([['a', 'admin', 2], ['b', 'write', 1]]);
  });
  test('a direction that nobody confirmed is none', () => {
    expect(relationsOf([link('a', 'b', 'read', { flow: 'unknown' })], ownerOf, new Set())[0]).toMatchObject({ toA: false, toB: false });
    expect(relationsOf([link('a', 'b', 'read', { flow: 'both' })], ownerOf, new Set())[0]).toMatchObject({ toA: true, toB: true });
  });
  test('who uses a system: those with rights in it, not its own vendor, and not for sign-in alone', () => {
    const connections = [link('a', '#desk', 'read'), link('c', '#desk', 'unknown'), link('d', '#desk', 'sign-in'), link('b', '#desk', 'admin'), link('#desk', 'e', 'write', { accessBy: 'from' }), link('#desk', 'f', 'read', { accessBy: 'to' })];
    expect(usersOfSystems(connections, ownerOf, new Set()).get('desk')).toEqual(new Set(['a', 'c', 'f']));
  });
});
