import type { OrdinaryRow } from './model.ts';
import { ACCESS_LEVELS } from './values.ts';

type Connection = OrdinaryRow<'connection'>;
type WithEnds = Pick<Connection, 'vendorId' | 'fromVendorId' | 'fromSystemId' | 'toVendorId' | 'toSystemId'>;
type WithAccess = Pick<Connection, 'id' | 'name' | 'accessLevel'>;
type WithProvider = WithAccess & Pick<Connection, 'vendorId'>;
const present = (ids: (string | null | undefined)[]) => [...new Set(ids.filter((id) => typeof id === 'string'))];

/** The systems that a connection starts or ends at. */
export const systemsOf = (c: WithEnds): string[] => present([c.fromSystemId, c.toSystemId]);

/** The vendors that a connection concerns: its own, those at its ends, and the owners of the systems at its ends. */
export const vendorsOf = (c: WithEnds, ownerOf: ReadonlyMap<string, string | null>): string[] =>
  present([c.vendorId, c.fromVendorId, c.toVendorId, ...systemsOf(c).map((id) => ownerOf.get(id))]);

const byNameAndId = (a: WithAccess, b: WithAccess): number => a.name.localeCompare(b.name) || (a.id! < b.id! ? -1 : 1);
/** Highest access level first, then by name, then by ID. */
export const byAccess = (a: WithAccess, b: WithAccess): number => ACCESS_LEVELS.indexOf(a.accessLevel) - ACCESS_LEVELS.indexOf(b.accessLevel) || byNameAndId(a, b);
/** The rank of a vendor by its ID, from ranksOf. It stands before the name: what a connection can do matters more than whose it is. */
type RankOf = (vendorId: string) => number;

/**
 * The same for a list to search in. `levelsOf` gives the levels that sources report for a connection. The highest one counts
 * if it is above the recorded one, because an incident can't wait for someone to correct a record. What is shown as the level stays the recorded one.
 */
export const byHighestAccess = (levelsOf: (c: WithAccess) => readonly WithAccess['accessLevel'][], rankOf: RankOf) => {
  const rank = (c: WithAccess) => Math.min(...[c.accessLevel, ...levelsOf(c)].map((level) => ACCESS_LEVELS.indexOf(level)));
  const recorded = (c: WithAccess) => ACCESS_LEVELS.indexOf(c.accessLevel);
  return (a: WithProvider, b: WithProvider): number => rank(a) - rank(b) || recorded(a) - recorded(b) || rankOf(a.vendorId) - rankOf(b.vendorId) || byNameAndId(a, b);
};

/** The same for paper, with the disabled ones after the others of their level. A status that isn't known may mean that it works. */
export const byAccessInUse = (rankOf: RankOf) => (a: WithProvider & Pick<Connection, 'status'>, b: WithProvider & Pick<Connection, 'status'>): number =>
  ACCESS_LEVELS.indexOf(a.accessLevel) - ACCESS_LEVELS.indexOf(b.accessLevel) || Number(a.status === 'disabled') - Number(b.status === 'disabled') || rankOf(a.vendorId) - rankOf(b.vendorId) || byNameAndId(a, b);

/** Groups records that can belong to several keys, in their order. */
export function groupByEach<T>(records: readonly T[], keysOf: (record: T) => string[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const record of records) {
    for (const key of keysOf(record)) {
      const group = groups.get(key);
      if (group) group.push(record);
      else groups.set(key, [record]);
    }
  }
  return groups;
}
