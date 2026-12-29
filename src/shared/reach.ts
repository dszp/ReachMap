import { groupByEach, systemsOf, vendorsOf } from './ends.ts';
import type { AccessLevel } from './format.ts';
import { type OrdinaryRow, isDate } from './model.ts';

// Three facts about each vendor and system, and the only place that works them out: what it is connected to, whether it
// holds data, and what it can access. They are separate, and any mix is possible. "no" is only ever an answer that someone
// recorded with its evidence. What nobody has shown is "unknown".

export const CONNECTED = ['yes', 'sign-in', 'off', 'no', 'unknown'] as const;
export const HOLDS = ['yes', 'no', 'unknown'] as const;
/** read-more: it can read, and what another of its connections allows isn't known. none: it only signs people in. off: all that gave it access is disabled. */
export const ACCESS = ['change', 'read-more', 'read', 'none', 'off', 'no', 'unknown'] as const;
export type Reach = { connected: (typeof CONNECTED)[number]; holds: (typeof HOLDS)[number]; access: (typeof ACCESS)[number] };

type Connection = Pick<OrdinaryRow<'connection'>, 'id' | 'vendorId' | 'fromVendorId' | 'fromSystemId' | 'toVendorId' | 'toSystemId' | 'accessLevel' | 'accessBy' | 'status'>;
export type Answers = 'isConnected' | 'holdsData' | 'canAccess';
export type ReachData = {
  vendors: readonly Pick<OrdinaryRow<'vendor'>, 'id' | Answers>[];
  systems: readonly Pick<OrdinaryRow<'system'>, 'id' | 'vendorId' | Answers>[];
  connections: readonly Connection[];
  dataItems: readonly Pick<OrdinaryRow<'data_item'>, 'vendorId' | 'systemId'>[];
};
type Kind = 'vendor' | 'system';

export const allows = (level: AccessLevel): 'change' | 'read' | 'none' | 'unknown' =>
  (({ admin: 'change', write: 'change', 'user-write': 'change', read: 'read', 'user-read': 'read', 'sign-in': 'none', unknown: 'unknown' } as const)[level]);

/** The end that has the access, or one that may have it, as nobody has said which. */
export type Holding = 'has' | 'may' | 'no';
export function holdingOf({ accessBy }: Pick<Connection, 'accessBy'>, isFrom: boolean, isTo: boolean): Holding {
  if (accessBy === 'unknown') return isFrom || isTo ? 'may' : 'no';
  return (isFrom && accessBy !== 'to') || (isTo && accessBy !== 'from') ? 'has' : 'no';
}

/** Whether a vendor or a system is at each end. A vendor is where its systems are. */
export const endsAt = (c: Connection, kind: Kind, id: string, ownerOf: ReadonlyMap<string, string | null>): { isFrom: boolean; isTo: boolean } => {
  const isAt = (vendorId: string | null, systemId: string | null) => (kind === 'system' ? systemId === id : systemId === null ? vendorId === id : ownerOf.get(systemId) === id);
  return { isFrom: isAt(c.fromVendorId, c.fromSystemId), isTo: isAt(c.toVendorId, c.toSystemId) };
};

/** `doubted` has the IDs of the connections that a source reports another status for. One of those may work, whatever is recorded. */
export function reachesOf({ vendors, systems, connections, dataItems }: ReachData, doubted: ReadonlySet<string>): (kind: Kind, id: string) => Reach {
  const ownerOf = new Map(systems.map((s) => [s.id!, s.vendorId]));
  const keyOf = (kind: Kind) => (id: string) => `${kind}:${id}`;
  const around = groupByEach(connections, (c) => [...systemsOf(c).map(keyOf('system')), ...vendorsOf(c, ownerOf).map(keyOf('vendor'))]);
  const holders = new Set<string>(dataItems.flatMap(({ vendorId, systemId }) => {
    const owner = systemId === null ? vendorId : ownerOf.get(systemId);
    return [...(systemId === null ? [] : [`system:${systemId}`]), ...(owner ? [`vendor:${owner}`] : [])];
  }));
  type Answered = Pick<ReachData['vendors'][number], Answers>;
  const answers = new Map<string, Answered>([...vendors.map((v) => [`vendor:${v.id}`, v] as const), ...systems.map((s) => [`system:${s.id}`, s] as const)]);
  const UNKNOWN: Answered = { isConnected: 'unknown', holdsData: 'unknown', canAccess: 'unknown' };
  const systemsOfVendor = Map.groupBy(systems, (s) => s.vendorId);
  const works = (c: Connection) => c.status !== 'disabled' || doubted.has(c.id!);

  return (kind, id) => {
    const key = `${kind}:${id}`;
    const all = around.get(key) ?? [];
    const live = all.filter(works);
    const holding = (c: Connection) => {
      const { isFrom, isTo } = endsAt(c, kind, id, ownerOf);
      return holdingOf(c, isFrom, isTo);
    };
    const answer = answers.get(key) ?? UNKNOWN;
    // "Yes" for one system is enough for its vendor. "No" for one says nothing about the others.
    const answered = kind === 'vendor' ? [answer, ...(systemsOfVendor.get(id) ?? [])] : [answer];
    const has = (field: Answers, value: string) => answered.some((one) => one[field] === value);
    const found = new Set<ReturnType<typeof allows>>(live.flatMap((c) => ({ has: [allows(c.accessLevel)], may: ['unknown' as const], no: [] })[holding(c)]));
    for (const can of ['change', 'read'] as const) if (has('canAccess', can)) found.add(can);
    return {
      connected: !all.length ? (has('isConnected', 'yes') ? 'yes' : answer.isConnected) : !live.length ? 'off' : live.every((c) => c.accessLevel === 'sign-in') ? 'sign-in' : 'yes',
      holds: holders.has(key) || has('holdsData', 'yes') ? 'yes' : answer.holdsData,
      access: found.has('change') ? 'change' : found.has('read') ? (found.has('unknown') ? 'read-more' : 'read') : found.has('unknown') ? 'unknown' : found.has('none') ? 'none'
        : answer.canAccess === 'no' ? 'no' : all.some((c) => holding(c) === 'has') ? 'off' : 'unknown',
    };
  };
}

/** What is at one end of a connection. */
export type Target = { kind: Kind; id: string | null; lastUsed: string | null };
/** What a vendor or a system can access through the connections that work, by what is allowed there. Each target has the latest date of use that is known. */
export function targetsOf(connections: readonly (Connection & { lastUsed: string | null })[], kind: Kind, id: string, ownerOf: ReadonlyMap<string, string | null>, doubted: ReadonlySet<string>): Map<ReturnType<typeof allows>, Target[]> {
  const found = new Map<ReturnType<typeof allows>, Map<string, Target>>();
  for (const c of connections) {
    if (c.status === 'disabled' && !doubted.has(c.id!)) continue;
    const { isFrom, isTo } = endsAt(c, kind, id, ownerOf);
    const holding = holdingOf(c, isFrom, isTo);
    if (holding === 'no') continue;
    const can = holding === 'has' ? allows(c.accessLevel) : 'unknown';
    const targets = found.get(can) ?? found.set(can, new Map()).get(can)!;
    const used = isDate(c.lastUsed) ? c.lastUsed : null;
    const [from, to] = [[c.fromVendorId, c.fromSystemId], [c.toVendorId, c.toSystemId]] as const;
    for (const [vendorId, systemId] of c.accessBy === 'both' && isFrom && isTo ? [from, to] : [isFrom && c.accessBy !== 'to' ? to : from]) {
      const target: Target = systemId === null ? { kind: 'vendor', id: vendorId, lastUsed: used } : { kind: 'system', id: systemId, lastUsed: used };
      const key = `${target.kind}:${target.id}`;
      const before = targets.get(key)?.lastUsed ?? null;
      targets.set(key, { ...target, lastUsed: before && (!used || before > used) ? before : used });
    }
  }
  return new Map([...found].map(([can, targets]) => [can, [...targets.values()]]));
}
/** The groups of targets, in order. */
export const CAN_IN = [['change', 'Can change data in'], ['read', 'Can only read data in'], ['unknown', 'Rights not confirmed in'], ['none', 'Signs people in with']] as const;

const CAN: Record<AccessLevel, string> = {
  admin: 'can do almost anything in', write: 'can change data in', unknown: 'has rights that nobody has confirmed in', 'user-write': 'can change data as the signed-in user in',
  read: 'can read data in', 'user-read': 'can read data as the signed-in user in', 'sign-in': 'signs people in with',
};
/** Who can act on whom, in a sentence: an arrow says only which way data moves. */
export function actsText({ accessBy, accessLevel }: Pick<Connection, 'accessBy' | 'accessLevel'>, from: string, to: string): string {
  if (accessBy === 'unknown') return `Nobody has confirmed whether ${from} or ${to} has the access.`;
  if (accessBy === 'both') return `${from} and ${to} each have this access to the other.`;
  const [who, whom] = accessBy === 'from' ? [from, to] : [to, from];
  return `${who} ${CAN[accessLevel]} ${whom}.`;
}
