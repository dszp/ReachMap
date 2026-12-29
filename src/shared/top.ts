import type { AccessLevel } from './format.ts';
import { groupByEach, systemsOf } from './ends.ts';
import type { RecordedValue } from './api.ts';
import type { OrdinaryRow } from './model.ts';
import { type Reach, allows, endsAt, holdingOf } from './reach.ts';
import { groupOf, rankOf } from './relationship.ts';
import { ACCESS_ENDS, ACCESS_LEVELS, ANSWERS, STATUSES } from './values.ts';

// Which vendors are the most critical, and the only place that works it out. Four facts that the map already records count the
// same: up to 3 points each. Only a confirmed fact gives points. What is unknown, or what a source reports beyond the record,
// gives none, but the total says what it could be. What someone decided about a place changes the place and never the points.

type Vendor = OrdinaryRow<'vendor'>;
type Connection = OrdinaryRow<'connection'>;
type DataItem = OrdinaryRow<'data_item'>;
type Report = { entity: string; entityId: string; field: string; value: RecordedValue };
export type TopData<C extends Connection = Connection, D extends DataItem = DataItem> = {
  /** All of these without the archived ones. */
  vendors: readonly Vendor[]; systems: readonly OrdinaryRow<'system'>[]; connections: readonly C[]; dataItems: readonly D[];
  ownerOf: ReadonlyMap<string, string | null>;
  reachOf: (kind: 'vendor' | 'system', id: string) => Reach;
  /** Those that differ from the record. */
  reports: readonly Report[];
};

export const FACT_KEYS = ['data', 'access', 'users', 'affected'] as const;
export type FactKey = (typeof FACT_KEYS)[number];
/** The rule as the page states it. The points below follow the same table, and a test compares the two. */
export const RULE: Record<FactKey, { name: string; three: string; two: string; one: string }> = {
  data: { name: 'The most sensitive data it holds', three: 'Restricted', two: 'Confidential', one: 'Internal' },
  access: { name: 'The most it can do elsewhere', three: 'Full or admin', two: 'Can change data', one: 'Can read data' },
  users: { name: 'How many vendors have access to it', three: '10 or more', two: '3 to 9', one: '1 or 2' },
  affected: { name: 'Who is affected', three: 'We use it, and clients have it from us or on their own', two: 'Only clients', one: 'Only us' },
};
export const MOST = FACT_KEYS.length * 3;

/** `most` is what the points would be if everything that isn't confirmed turned out to be the worst case. */
export type Fact = {
  points: number; most: number;
  /** What isn't confirmed, to follow "Not confirmed:". Empty if nothing could add points. */
  open: string[];
  /** A source reports something else about it than what is recorded. */
  isDisputed: boolean;
};
export type Ranked<C extends Connection = Connection, D extends DataItem = DataItem> = {
  vendor: Vendor; facts: Record<FactKey, Fact>; points: number; most: number;
  /** Its number if only the points decided. */
  place: number;
  /** Most sensitive first. */
  items: D[];
  /** What gives it the most access, if a connection does. */
  strongest: C | undefined;
  /** The IDs of the vendors that are confirmed to have access to it. */
  users: string[];
  holdsClientData: boolean;
  /** The same two as they could be. */
  best: { users: number; holdsClientData: boolean };
};

const SENSITIVITY_POINTS: Record<DataItem['sensitivity'], number> = { restricted: 3, confidential: 2, internal: 1, public: 0 };
const levelPoints = (level: AccessLevel): number => (level === 'admin' ? 3 : ({ change: 2, read: 1, none: 0, unknown: 0 } as const)[allows(level)]);
const userPoints = (n: number): number => (n >= 10 ? 3 : n >= 3 ? 2 : n ? 1 : 0);
const max = (numbers: Iterable<number>): number => Math.max(0, ...numbers);
const isIn = <T extends string>(list: readonly T[], value: unknown): value is T => (list as readonly unknown[]).includes(value);

/** What a source says of a field, beside the record. A value that the field can't have says nothing. */
const reported = <T extends string>(reports: readonly Report[], field: string, list: readonly T[]): T[] => reports.flatMap((r) => (r.field === field && isIn(list, r.value) ? [r.value] : []));
const ENDS = ['fromVendorId', 'fromSystemId', 'toVendorId', 'toSystemId'] as const;
const CONNECTION_FIELDS: readonly string[] = [...ENDS, 'accessLevel', 'accessBy', 'status'];
/** The connection as recorded, then in every way that sources say it could be. */
export function versionsOf<C extends Connection>(c: C, reports: readonly Report[]): C[] {
  const ends = reports.filter(({ field }) => isIn(ENDS, field));
  const places = [c, ...(ends.length ? [{ ...c, ...Object.fromEntries(ends.map(({ field, value }) => [field, value])) }] : [])];
  return places.flatMap((place) => [c.accessLevel, ...reported(reports, 'accessLevel', ACCESS_LEVELS)].flatMap((accessLevel) =>
    [c.accessBy, ...reported(reports, 'accessBy', ACCESS_ENDS)].flatMap((accessBy) => [c.status, ...reported(reports, 'status', STATUSES)].map((status) => ({ ...place, accessLevel, accessBy, status })))));
}

/** The vendor at each end. null: a system that has no vendor. */
export const vendorsAt = (c: Connection, ownerOf: ReadonlyMap<string, string | null>): { from: string | null; to: string | null } => ({
  from: c.fromSystemId === null ? c.fromVendorId : ownerOf.get(c.fromSystemId) ?? null, to: c.toSystemId === null ? c.toVendorId : ownerOf.get(c.toSystemId) ?? null,
});

type Tie = { points: number; holdsClientData: boolean; users: number; name: string };
/** The order: points, then a vendor that holds client data, then the one that more vendors have access to, then the name. */
const compare = (a: Tie, b: Tie): number => b.points - a.points || Number(b.holdsClientData) - Number(a.holdsClientData) || b.users - a.users || a.name.localeCompare(b.name);
const now = ({ vendor, points, holdsClientData, users }: Ranked): Tie => ({ points, holdsClientData, users: users.length, name: vendor.name });
const atBest = ({ vendor, most, best }: Ranked): Tie => ({ points: most, ...best, name: vendor.name });

/** Every vendor, in the order of the points alone. */
export function rankOfAll<C extends Connection, D extends DataItem>({ vendors, systems, connections, dataItems, ownerOf, reachOf, reports }: TopData<C, D>): Ranked<C, D>[] {
  const reportsOf = Map.groupBy(reports, ({ entity, entityId }) => `${entity}/${entityId}`);
  const about = (entity: string, id: string) => reportsOf.get(`${entity}/${id}`) ?? [];
  type Known = { recorded: C; possible: C[]; reports: Report[] };
  const known = connections.map((recorded): Known => ({ recorded, possible: versionsOf(recorded, about('connection', recorded.id!)), reports: about('connection', recorded.id!) }));
  const around = groupByEach(known, ({ possible }) => [...new Set(possible.flatMap((c) => Object.values(vendorsAt(c, ownerOf))).filter((id) => id !== null))]);
  const systemsOfVendor = Map.groupBy(systems, (system) => system.vendorId);
  const itemsOf = Map.groupBy(dataItems, (item) => item.vendorId ?? ownerOf.get(item.systemId ?? '') ?? null);

  const ranked = vendors.map((vendor): Ranked<C, D> => {
    const id = vendor.id!;
    const reach = reachOf('vendor', id);
    const own = about('vendor', id);
    const near = around.get(id) ?? [];
    const says = (field: string) => own.some((r) => r.field === field);
    const isDoubted = near.some((one) => one.reports.some(({ field }) => CONNECTION_FIELDS.includes(field)));
    const works = (c: C) => c.status !== 'disabled';
    const heldBy = (c: C) => { const { isFrom, isTo } = endsAt(c, 'vendor', id, ownerOf); return holdingOf(c, isFrom, isTo); };

    const items = (itemsOf.get(id) ?? []).toSorted((a, b) => SENSITIVITY_POINTS[b.sensitivity] - SENSITIVITY_POINTS[a.sensitivity] || a.dataType.localeCompare(b.dataType));
    const dataPoints = max(items.map((item) => SENSITIVITY_POINTS[item.sensitivity]));
    // "Yes" without any kind of data says nothing about how sensitive it is. With one, the kinds that are recorded count as all of them.
    const isDataOpen = !items.length && (reach.holds !== 'no' || reported(own, 'holdsData', ANSWERS).some((answer) => answer !== 'no'));

    const mine = near.filter(({ recorded }) => works(recorded) && heldBy(recorded) === 'has');
    const strongest = mine.map(({ recorded }) => recorded).filter((c) => c.accessLevel !== 'unknown').sort((a, b) => ACCESS_LEVELS.indexOf(a.accessLevel) - ACCESS_LEVELS.indexOf(b.accessLevel) || a.name.localeCompare(b.name))[0];
    // An answer about the vendor, or about one of its systems, counts too. Not reach: it also counts what only a source says still works.
    const answered = max([vendor, ...(systemsOfVendor.get(id) ?? [])].map(({ canAccess }) => (canAccess === 'change' ? 2 : canAccess === 'read' ? 1 : 0)));
    const accessPoints = Math.max(strongest ? levelPoints(strongest.accessLevel) : 0, answered);
    const couldDo = near.flatMap(({ possible }) => possible.filter(works).map((c) => ({ has: c.accessLevel === 'unknown' ? 3 : levelPoints(c.accessLevel), may: 3, no: 0 })[heldBy(c)]));
    const answers = reported(own, 'canAccess', ['change', 'read', 'unknown'] as const).map((answer) => ({ change: 2, read: 1, unknown: 3 })[answer]);
    const isAccessOpen = reach.access === 'unknown';
    const accessMost = Math.max(accessPoints, isAccessOpen ? 3 : 0, ...couldDo, ...answers);

    const usersIn = (c: C): { sure: string[]; maybe: string[] } => {
      if (!works(c) || c.accessLevel === 'sign-in') return { sure: [], maybe: [] };
      const { from, to } = vendorsAt(c, ownerOf);
      const others = (from === id && to !== id ? [[to, holdingOf(c, false, true)]] : to === id && from !== id ? [[from, holdingOf(c, true, false)]] : []) as [string | null, ReturnType<typeof holdingOf>][];
      const holders = (isSure: boolean) => others.flatMap(([other, holding]) => (other !== null && holding !== 'no' && (holding === 'has' && c.accessLevel !== 'unknown') === isSure ? [other] : []));
      return { sure: holders(true), maybe: holders(false) };
    };
    const users = [...new Set(near.flatMap(({ recorded }) => usersIn(recorded).sure))];
    const possibleUsers = new Set([...users, ...near.flatMap(({ possible }) => possible.flatMap((c) => { const { sure, maybe } = usersIn(c); return [...sure, ...maybe]; }))]);

    // No recorded connection is not "nothing connects to it": only a recorded "no" is.
    const isListed = near.some(({ recorded }) => Object.values(vendorsAt(recorded, ownerOf)).includes(id));
    const areUsersOpen = !isListed && (reach.connected !== 'no' || reported(own, 'isConnected', ANSWERS).some((answer) => answer !== 'no'));
    // Any number of the others, so the most points and the first place among the same points.
    const usersMost = areUsersOpen ? Math.max(vendors.length, 10) : possibleUsers.size;

    const isYes = (field: 'internal' | 'soldToClients' | 'clientsUse') => vendor[field] === 'yes';
    const couldBe = (field: 'internal' | 'soldToClients' | 'clientsUse') => vendor[field] !== 'no' || reported(own, field, ANSWERS).some((answer) => answer !== 'no');
    const [forClients, forUs] = [isYes('soldToClients') || isYes('clientsUse') ? 2 : 0, isYes('internal') ? 1 : 0];
    const [forClientsMost, forUsMost] = [couldBe('soldToClients') || couldBe('clientsUse') ? 2 : 0, couldBe('internal') ? 1 : 0];

    const fact = (points: number, most: number, open: (string | false)[], isDisputed: boolean): Fact => ({ points, most, open: most > points ? open.filter((text) => text !== false) : [], isDisputed });
    const facts: Record<FactKey, Fact> = {
      data: fact(dataPoints, isDataOpen ? 3 : dataPoints, [reach.holds === 'yes' ? 'how sensitive its data is' : 'whether it holds data'], says('holdsData')),
      access: fact(accessPoints, accessMost, [isAccessOpen && !mine.length ? 'what it can do elsewhere' : 'what some of its connections allow'], says('canAccess') || isDoubted),
      users: fact(userPoints(users.length), userPoints(usersMost), [areUsersOpen ? 'whether any vendor has access to it' : 'whether some vendors have access to it'], isDoubted || (!isListed && says('isConnected'))),
      affected: fact(forClients + forUs, forClientsMost + forUsMost, [
        forUsMost > forUs && 'whether we use it', forClientsMost > forClients && couldBe('soldToClients') && 'whether we sell it', forClientsMost > forClients && couldBe('clientsUse') && 'whether clients use it',
      ], (['internal', 'soldToClients', 'clientsUse'] as const).some(says)),
    };
    const sum = (key: 'points' | 'most') => FACT_KEYS.reduce((total, name) => total + facts[name][key], 0);
    const holdsClientData = items.some(({ about: whose }) => whose === 'clients' || whose === 'both');
    return {
      vendor, facts, points: sum('points'), most: sum('most'), place: 0, items, strongest, users, holdsClientData,
      best: { users: usersMost, holdsClientData: holdsClientData || isDataOpen || items.some(({ about: whose }) => whose === 'unknown') },
    };
  }).sort((a, b) => compare(now(a), now(b)));
  return ranked.map((one, i) => ({ ...one, place: i + 1 }));
}

export type TopList<R extends Ranked = Ranked> = {
  /** Those that someone put at the top, then the points. */
  list: R[];
  keptOut: R[];
  /** What we use or sell that could pass the last place, the one with the highest place now first. */
  could: R[];
  /** How many other vendors could: only clients use them, or nobody has confirmed what they are to us. */
  couldToo: number;
};
/** `size` is how many the list has. It has more only if more than that were put at the top. */
export function topOf<R extends Ranked>(ranked: readonly R[], size: number): TopList<R> {
  const called = (call: Vendor['topCall']) => ranked.filter(({ vendor }) => (vendor.topCall ?? 'points') === call);
  const [pinned, keptOut, rest] = [called('top'), called('out'), called('points')];
  const byPoints = rest.slice(0, Math.max(0, size - pinned.length));
  const last = byPoints.at(-1);
  const passing = last ? rest.slice(byPoints.length).filter((one) => compare(atBest(one), now(last)) < 0) : [];
  const isOurs = ({ vendor }: R) => rankOf(groupOf(vendor)) === 0;
  // In the order of the places. By what they could be, the vendors that nothing is known about would come first.
  const could = passing.filter(isOurs);
  return { list: [...pinned, ...byPoints], keptOut, could, couldToo: passing.length - could.length };
}

/** What two vendors have between them. */
export type Relation<C extends Connection = Connection> = {
  /** The highest level, and the line has its color. */
  level: AccessLevel;
  a: string; b: string;
  /** Whether data moves to each of the two. Both false: nobody has confirmed the direction. */
  toA: boolean; toB: boolean;
  /** One for each answer to who has the access: the connection that allows the most, and how many there are. */
  acts: { connection: C; count: number }[];
};
/** Direct connections between two vendors that work, or may work. A connection to a system counts for its vendor. */
export function relationsOf<C extends Connection>(connections: readonly C[], ownerOf: ReadonlyMap<string, string | null>, doubted: ReadonlySet<string>): Relation<C>[] {
  const pairs = new Map<string, { a: string; b: string; connections: C[] }>();
  for (const c of connections) {
    const { from, to } = vendorsAt(c, ownerOf);
    if (from === null || to === null || from === to || (c.status === 'disabled' && !doubted.has(c.id!))) continue;
    const [a, b] = from < to ? [from, to] : [to, from];
    const pair = pairs.get(`${a}|${b}`) ?? pairs.set(`${a}|${b}`, { a, b, connections: [] }).get(`${a}|${b}`)!;
    pair.connections.push(c);
  }
  const byLevel = (x: C, y: C) => ACCESS_LEVELS.indexOf(x.accessLevel) - ACCESS_LEVELS.indexOf(y.accessLevel) || x.name.localeCompare(y.name);
  return [...pairs.values()].map(({ a, b, connections: all }) => {
    const sorted = all.toSorted(byLevel);
    const moves = (to: string) => all.some((c) => c.flow === 'both' || (c.flow !== 'unknown' && vendorsAt(c, ownerOf)[c.flow === 'forward' ? 'to' : 'from'] === to));
    const holder = (c: C) => (c.accessBy === 'both' || c.accessBy === 'unknown' ? c.accessBy : vendorsAt(c, ownerOf)[c.accessBy]!);
    return { a, b, level: sorted[0]!.accessLevel, toA: moves(a), toB: moves(b), acts: [...Map.groupBy(sorted, holder).values()].map((group) => ({ connection: group[0]!, count: group.length })) };
  });
}

/** The vendors that can read or change data in each system, or may: nobody has confirmed their rights. The vendor of the system isn't one of them. */
export function usersOfSystems(connections: readonly Connection[], ownerOf: ReadonlyMap<string, string | null>, doubted: ReadonlySet<string>): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  for (const c of connections) {
    if (c.accessLevel === 'sign-in' || (c.status === 'disabled' && !doubted.has(c.id!))) continue;
    const { from, to } = vendorsAt(c, ownerOf);
    for (const system of systemsOf(c)) {
      for (const [vendor, isHolder] of [[from, c.toSystemId === system && c.accessBy !== 'to'], [to, c.fromSystemId === system && c.accessBy !== 'from']] as const) {
        if (isHolder && vendor !== null && vendor !== ownerOf.get(system)) (found.get(system) ?? found.set(system, new Set()).get(system)!).add(vendor);
      }
    }
  }
  return found;
}
