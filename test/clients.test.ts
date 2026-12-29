import { describe, expect, test } from 'vitest';
import { CATEGORIES, type Wanted, clientsOf, kindsOf, rowIdOf } from '../src/shared/clients.ts';
import type { OrdinaryRow } from '../src/shared/model.ts';
import { reachesOf } from '../src/shared/reach.ts';
import { GROUPS } from '../src/shared/relationship.ts';
import { doubtedStatus } from '../src/shared/reported.ts';
import { ACCESS_ENDS, ACCESS_LEVELS, ANSWERS, STATUSES, SUBJECTS } from '../src/shared/values.ts';
import { FACTS_OF, NO_EVIDENCE } from './fixture.ts';

// Who has our clients' data: each vendor in one category, and never a "no" that nobody recorded.

type Vendor = OrdinaryRow<'vendor'>;
type System = OrdinaryRow<'system'>;
type Connection = OrdinaryRow<'connection'>;
type Item = OrdinaryRow<'data_item'>;
const UNKNOWN = { holdsData: 'unknown', canAccess: 'unknown', isConnected: 'unknown' } as const;
const NO = { holdsData: 'no', canAccess: 'no', isConnected: 'no' } as const;
const vendor = (id: string, more: Partial<Vendor> = {}) => ({ ...NO_EVIDENCE, ...FACTS_OF.internal, ...UNKNOWN, id, name: id, version: 1, archived: 0, ...more }) as Vendor;
const system = (id: string, vendorId: string | null, more: Partial<System> = {}) => ({ ...UNKNOWN, id, name: id, vendorId, version: 1, archived: 0, ...more }) as System;
let n = 0;
/** `from` has the access. A "#" before an ID stands for a system. */
const link = (from: string, to: string, accessLevel: Connection['accessLevel'], more: Partial<Connection> = {}) => {
  const end = (text: string) => (text.startsWith('#') ? [null, text.slice(1)] : [text, null]);
  const [[fromVendorId, fromSystemId], [toVendorId, toSystemId]] = [end(from), end(to)];
  return { id: `c${n += 1}`, name: 'c', vendorId: from, fromVendorId, fromSystemId, toVendorId, toSystemId, accessLevel, accessBy: 'from', status: 'enabled', flow: 'forward', ...more } as Connection;
};
const item = (at: string, about: Item['about'], more: Partial<Item> = {}) =>
  ({ id: `i${n += 1}`, vendorId: at.startsWith('#') ? null : at, systemId: at.startsWith('#') ? at.slice(1) : null, dataType: 'Contacts', sensitivity: 'confidential', about, ...more }) as Item;
const report = (entity: string, entityId: string, field: string, value: string) => ({ entity, entityId, field, value });
type World = { vendors?: Vendor[]; systems?: System[]; connections?: Connection[]; dataItems?: Item[]; reports?: ReturnType<typeof report>[] };
const rowsOf = ({ vendors = [vendor('a')], systems = [], connections = [], dataItems = [], reports = [] }: World, wanted?: Wanted) => clientsOf({
  vendors, connections, dataItems, reports, ownerOf: new Map(systems.map((s) => [s.id!, s.vendorId])), reachOf: reachesOf({ vendors, systems, connections, dataItems }, doubtedStatus(reports)),
}, wanted);
const of = (world: World, wanted?: Wanted, id = 'a') => rowsOf(world, wanted).find((row) => row.vendor.id === id)!;
const categoryOf = (world: World, wanted?: Wanted) => of(world, wanted).category;
/** Desk is recorded as having our clients' data. */
const DESK = { systems: [system('desk', null)], dataItems: [item('#desk', 'both')] };

describe('a copy', () => {
  test.each([['clients', 'copy'], ['both', 'copy'], ['us', 'other'], ['unknown', 'open']] as const)('of data about %s: %s', (about, category) => {
    expect(categoryOf({ vendors: [vendor('a', { canAccess: 'no', isConnected: 'no' })], dataItems: [item('a', about)] })).toBe(category);
  });
  test('in a system of the vendor is a copy of the vendor', () => {
    expect(categoryOf({ systems: [system('mine', 'a')], dataItems: [item('#mine', 'clients')] })).toBe('copy');
  });
  test('"holds data" without a kind of data does not say whose it is', () => expect(categoryOf({ vendors: [vendor('a', { ...NO, holdsData: 'yes' })] })).toBe('open'));
  test('one kind of clients’ data is enough, whatever else is not known', () => {
    expect(categoryOf({ dataItems: [item('a', 'us'), item('a', 'unknown'), item('a', 'clients')] })).toBe('copy');
    expect(categoryOf({ vendors: [vendor('a', NO)], dataItems: [item('a', 'us'), item('a', 'unknown')] })).toBe('open');
  });
});

describe('a no', () => {
  test('is only what someone recorded, for the copy and for the access', () => {
    expect(categoryOf({ vendors: [vendor('a', NO)] })).toBe('none');
    for (const field of ['holdsData', 'canAccess'] as const) expect(categoryOf({ vendors: [vendor('a', { ...NO, [field]: 'unknown' })] }), field).toBe('open');
    expect(categoryOf({})).toBe('open');
  });
  test('is not firm if a source says otherwise', () => {
    for (const [field, value] of [['holdsData', 'yes'], ['holdsData', 'unknown'], ['canAccess', 'read']] as const) {
      expect(categoryOf({ vendors: [vendor('a', NO)], reports: [report('vendor', 'a', field, value)] }), `${field} ${value}`).toBe('open');
    }
  });
  test('is there for our own data only if the access is known too', () => {
    expect(categoryOf({ dataItems: [item('a', 'us')] })).toBe('open');
    expect(categoryOf({ dataItems: [item('a', 'us')], connections: [link('a', '#desk', 'sign-in')], systems: [system('desk', null)] })).toBe('other');
  });
});

describe('access', () => {
  const holdsNone = [vendor('a', { holdsData: 'no' })];
  test.each([['admin', 'change'], ['write', 'change'], ['user-write', 'change'], ['read', 'read'], ['user-read', 'read'], ['sign-in', 'none'], ['unknown', 'open']] as const)('%s to a place with clients’ data: %s', (level, category) => {
    expect(categoryOf({ ...DESK, vendors: holdsNone, connections: [link('a', '#desk', level)] })).toBe(category);
  });
  test('with a copy is a row of its own only if it can change it', () => {
    const dataItems = [...DESK.dataItems, item('a', 'clients')];
    expect(categoryOf({ ...DESK, dataItems, connections: [link('a', '#desk', 'write')] })).toBe('copy-change');
    expect(of({ ...DESK, dataItems, connections: [link('a', '#desk', 'read')] })).toMatchObject({ category: 'copy', can: 'read', reads: [{ kind: 'system', id: 'desk' }] });
  });
  test('counts only if the place is recorded as having clients’ data', () => {
    const at = (dataItems: Item[], more: Partial<System> = {}) => categoryOf({ vendors: holdsNone, systems: [system('desk', null, more)], dataItems, connections: [link('a', '#desk', 'admin')] });
    expect(at([]), 'nobody has said').toBe('open');
    expect(at([item('#desk', 'unknown')]), 'nobody has said whose it is').toBe('open');
    expect(at([item('#desk', 'us')]), 'only ours').toBe('none');
    expect(at([], { holdsData: 'no' }), 'it keeps nothing').toBe('none');
  });
  test('is not confirmed if nobody has said which end has it, and does not count for the other end', () => {
    expect(categoryOf({ ...DESK, vendors: holdsNone, connections: [link('a', '#desk', 'admin', { accessBy: 'unknown' })] })).toBe('open');
    expect(categoryOf({ ...DESK, vendors: [vendor('a', NO)], connections: [link('a', '#desk', 'admin', { accessBy: 'to' })] })).toBe('none');
  });
  test('through a disabled connection does not count, unless a source says that it works', () => {
    const connections = [link('a', '#desk', 'admin', { status: 'disabled' })];
    expect(categoryOf({ ...DESK, vendors: holdsNone, connections })).toBe('none');
    expect(categoryOf({ ...DESK, vendors: holdsNone, connections, reports: [report('connection', connections[0]!.id!, 'status', 'enabled')] })).toBe('open');
  });
  test('that only a source reports is not confirmed', () => {
    const connections = [link('a', '#desk', 'sign-in')];
    expect(categoryOf({ ...DESK, vendors: holdsNone, connections, reports: [report('connection', connections[0]!.id!, 'accessLevel', 'admin')] })).toBe('open');
  });
  test('to its own system is not elsewhere, and a system of the vendor acts for it', () => {
    const systems = [system('mine', 'a'), system('desk', null)];
    expect(categoryOf({ systems, dataItems: [item('#mine', 'clients')], connections: [link('a', '#mine', 'admin')] })).toBe('copy');
    expect(of({ systems, dataItems: [item('#desk', 'clients')], connections: [link('#mine', '#desk', 'write')] })).toMatchObject({ category: 'change', has: 'open', changes: [{ id: 'desk' }] });
  });
  test('that is recorded without a connection does not say where', () => expect(categoryOf({ vendors: [vendor('a', { ...NO, canAccess: 'change' })] })).toBe('open'));
  test('names a place once, with the most that it can do there', () => {
    expect(of({ ...DESK, connections: [link('a', '#desk', 'read'), link('a', '#desk', 'write'), link('a', '#desk', 'admin')] })).toMatchObject({ changes: [{ id: 'desk' }], reads: [] });
  });
});

describe('a filter', () => {
  const PASSWORDS = { kind: 'passwords', sensitivity: '' };
  const RESTRICTED = { kind: '', sensitivity: 'restricted' };
  const passwords = (at: string) => item(at, 'clients', { dataType: 'Passwords', sensitivity: 'restricted' });
  test.each([['a kind', PASSWORDS], ['a sensitivity', RESTRICTED]])('by %s counts only that data', (_, wanted) => {
    expect(of({ dataItems: [passwords('a'), item('a', 'clients')] }, wanted)).toMatchObject({ category: 'copy', items: [{ dataType: 'Passwords' }] });
    expect(categoryOf({ vendors: [vendor('a', { canAccess: 'no', isConnected: 'no' })], dataItems: [item('a', 'clients')] }, wanted), 'other data').toBe('other');
    expect(categoryOf({ ...DESK, vendors: [vendor('a', { holdsData: 'no' })], connections: [link('a', '#desk', 'admin')] }, wanted), 'access to other data').toBe('none');
  });
  test('leaves a vendor without a recorded kind as not confirmed, and a recorded no as a no', () => {
    expect(categoryOf({ vendors: [vendor('a', { ...NO, holdsData: 'yes' })] }, PASSWORDS)).toBe('open');
    expect(categoryOf({ vendors: [vendor('a', NO)] }, PASSWORDS)).toBe('none');
  });
  test('offers each kind that could be clients’ data once', () => {
    expect(kindsOf([item('a', 'clients', { dataType: 'Mail' }), item('b', 'unknown', { dataType: 'mail ' }), item('b', 'us', { dataType: 'Payroll' })]).map(({ value }) => value)).toEqual(['mail']);
  });
});

test('every vendor is in exactly one row, whatever is recorded', () => {
  const systems = [system('desk', null), system('ours', null), system('blank', null)];
  const dataItems = [item('#desk', 'clients'), item('#ours', 'us')];
  const vendors: Vendor[] = [];
  const connections: Connection[] = [];
  for (const group of GROUPS) for (const holdsData of ANSWERS) for (const about of [undefined, ...SUBJECTS]) for (const level of [undefined, ...ACCESS_LEVELS]) {
    const id = `v${vendors.length}`;
    vendors.push(vendor(id, { ...FACTS_OF[group], holdsData }));
    if (about) dataItems.push(item(id, about));
    if (level) connections.push(link(id, ['#desk', '#ours', '#blank'][vendors.length % 3]!, level, { accessBy: ACCESS_ENDS[vendors.length % ACCESS_ENDS.length]!, status: STATUSES[vendors.length % STATUSES.length]! }));
  }
  const rows = rowsOf({ vendors, systems, dataItems, connections });
  expect(new Set(rows.map((row) => row.vendor.id)).size).toBe(vendors.length);
  expect(rows).toHaveLength(vendors.length);
  expect(new Set(rows.map(({ category }) => category))).toEqual(new Set(CATEGORIES));
  // A "no" needs a recorded one, and a copy needs data that is recorded as our clients'.
  for (const { category, vendor: { id, holdsData } } of rows) {
    const about = dataItems.filter((one) => one.vendorId === id).map((one) => one.about);
    if (category === 'none') expect([holdsData, about], id).toEqual(['no', []]);
    expect(category.startsWith('copy'), id).toBe(about.some((one) => one === 'clients' || one === 'both'));
  }
});
test('the most sensitive data comes first, then the name', () => {
  const dataItems = [item('b', 'clients'), item('a', 'clients'), item('c', 'clients', { sensitivity: 'restricted' })];
  expect(rowsOf({ vendors: ['a', 'b', 'c', 'd'].map((id) => vendor(id)), dataItems }).map((row) => row.vendor.id)).toEqual(['c', 'a', 'b', 'd']);
});
test('an address can only open a row that exists', () => {
  expect(rowIdOf('internal.copy')).toBe('internal.copy');
  for (const wrong of ['internal', 'internal.x', 1, undefined]) expect(rowIdOf(wrong)).toBeUndefined();
});
