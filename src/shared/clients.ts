import type { RecordedValue } from './api.ts';
import { groupByEach } from './ends.ts';
import type { OrdinaryRow } from './model.ts';
import { type Reach, allows, holdingOf } from './reach.ts';
import { GROUPS, type Group, groupOf } from './relationship.ts';
import { fold } from './search.ts';
import { versionsOf } from './top.ts';
import { SENSITIVITIES } from './values.ts';

// Which vendors keep or can reach our clients' data, and the only place that works it out. Each vendor is in one category, and
// "no" is only what someone recorded. What isn't known about whose data it is, where it is or what a connection allows is "open".

type Vendor = OrdinaryRow<'vendor'>;
type Connection = OrdinaryRow<'connection'>;
type DataItem = OrdinaryRow<'data_item'>;
type Report = { entity: string; entityId: string; field: string; value: RecordedValue };
export type ClientsData<D extends DataItem = DataItem> = {
  /** All of these without the archived ones. */
  vendors: readonly Vendor[]; connections: readonly Connection[]; dataItems: readonly D[];
  /** It also has the archived systems, because a current connection can still end at one. */
  ownerOf: ReadonlyMap<string, string | null>;
  reachOf: (kind: 'vendor' | 'system', id: string) => Reach;
  /** Those that differ from the record. */
  reports: readonly Report[];
};
/** Which data counts. An empty value stands for all of it. */
export type Wanted = { kind: string; sensitivity: string };

/**
 * Whether a place has the wanted data of clients. other: kinds of data are recorded there, and none of them is that. open:
 * nobody has confirmed whether there is any, or whose it is.
 */
export type Has = 'yes' | 'open' | 'other' | 'no';
/** What a vendor can do with it in other places. none: nothing, as far as someone recorded. */
export type Can = 'change' | 'read' | 'open' | 'none';
export type Place = { kind: 'vendor' | 'system'; id: string };

/** In order: a vendor is in the first that fits. The last three have no confirmed copy and no confirmed access. */
export const CATEGORIES = ['copy-change', 'copy', 'change', 'read', 'open', 'other', 'none'] as const;
export type Category = (typeof CATEGORIES)[number];
export type ClientsRow<D extends DataItem = DataItem> = {
  vendor: Vendor; group: Group; category: Category; has: Has; can: Can;
  /** The wanted data that it keeps, most sensitive first. */
  items: D[];
  /** Where it can change the wanted data, or read it. A place is in one of the two. */
  changes: Place[]; reads: Place[];
};
/** The groups as the page lists them. What isn't in use is left out of the counts. */
export const CLIENTS_GROUPS = ['both', 'internal', 'sold', 'clients', 'unknown'] as const satisfies readonly Group[];

const categoryOf = (has: Has, can: Can): Category => {
  if (has === 'yes') return can === 'change' ? 'copy-change' : 'copy';
  if (can === 'change' || can === 'read') return can;
  return has === 'open' || can === 'open' ? 'open' : has === 'other' ? 'other' : 'none';
};
const placeKey = ({ kind, id }: Place) => `${kind}:${id}`;

export function clientsOf<D extends DataItem>({ vendors, connections, dataItems, ownerOf, reachOf, reports }: ClientsData<D>, wanted: Wanted = { kind: '', sensitivity: '' }): ClientsRow<D>[] {
  const reportsOf = Map.groupBy(reports, ({ entity, entityId }) => `${entity}/${entityId}`);
  const about = (entity: string, id: string) => reportsOf.get(`${entity}/${id}`) ?? [];
  /** A source says something other than the recorded "no". */
  const isDenied = (id: string, field: string) => about('vendor', id).some((r) => r.field === field && r.value !== 'no');
  // A vendor is where its systems are.
  const itemsAt = groupByEach(dataItems, ({ vendorId, systemId }) => {
    const owner = systemId === null ? vendorId : ownerOf.get(systemId);
    return [...(systemId === null ? [] : [placeKey({ kind: 'system', id: systemId })]), ...(owner ? [placeKey({ kind: 'vendor', id: owner })] : [])];
  });
  const isWanted = (item: D) => (!wanted.kind || fold(item.dataType) === wanted.kind) && (!wanted.sensitivity || item.sensitivity === wanted.sensitivity);
  const known = new Map<string, Has>();
  const hasAt = (place: Place): Has => {
    const work = (): Has => {
      const items = itemsAt.get(placeKey(place)) ?? [];
      // Without any kind of data, "holds data" doesn't say whose it is.
      if (!items.length) return reachOf(place.kind, place.id).holds === 'no' && !(place.kind === 'vendor' && isDenied(place.id, 'holdsData')) ? 'no' : 'open';
      const subjects = new Set(items.filter(isWanted).map((item) => item.about));
      return subjects.has('clients') || subjects.has('both') ? 'yes' : subjects.has('unknown') ? 'open' : 'other';
    };
    return known.get(placeKey(place)) ?? known.set(placeKey(place), work()).get(placeKey(place))!;
  };
  const endsIn = (c: Connection) => ([['from', c.fromVendorId, c.fromSystemId], ['to', c.toVendorId, c.toSystemId]] as const).map(([side, vendorId, systemId]) => ({
    side, owner: systemId === null ? vendorId : ownerOf.get(systemId) ?? null,
    place: systemId !== null ? { kind: 'system', id: systemId } as const : vendorId !== null ? { kind: 'vendor', id: vendorId } as const : null,
  }));
  /** What a vendor can do with the wanted data through a connection as it is, or as a source says it is. */
  const throughOf = (c: Connection, id: string): { can: Can; place: Place | null }[] => {
    if (c.status === 'disabled') return [];
    const ends = endsIn(c);
    return ends.flatMap(({ side, owner }, i) => {
      const far = ends[1 - i]!;
      // Between two places of its own, nothing is elsewhere.
      if (owner !== id || far.owner === id) return [];
      const holding = holdingOf(c, side === 'from', side === 'to');
      const level = allows(c.accessLevel);
      if (holding === 'no' || level === 'none') return [];
      const has = far.place ? hasAt(far.place) : 'open';
      const can = has === 'other' || has === 'no' ? 'none' : has === 'open' || holding === 'may' || level === 'unknown' ? 'open' : level;
      return [{ can, place: far.place }];
    });
  };
  const versions = connections.map((c) => versionsOf(c, about('connection', c.id!)));
  const around = groupByEach(versions, (all) => [...new Set(all.flatMap((c) => endsIn(c).flatMap(({ owner }) => (owner === null ? [] : [owner]))))]);

  return vendors.map((vendor) => {
    const id = vendor.id!;
    const near = around.get(id) ?? [];
    const recorded = near.flatMap(([c]) => throughOf(c!, id));
    const placesOf = (can: Can) => [...new Map(recorded.flatMap((one) => (one.can === can && one.place ? [[placeKey(one.place), one.place] as const] : []))).values()];
    const changes = placesOf('change');
    const changed = new Set(changes.map(placeKey));
    const reads = placesOf('read').filter((place) => !changed.has(placeKey(place)));

    const { access } = reachOf('vendor', id);
    const isOpen = access === 'unknown' || recorded.some(({ can }) => can === 'open')
      // It can change or read data somewhere, but no connection says where.
      || (['change', 'read', 'read-more'].includes(access) && !recorded.length)
      || isDenied(id, 'canAccess') || near.some((all) => all.slice(1).some((c) => throughOf(c, id).some(({ can }) => can !== 'none')));
    const has = hasAt({ kind: 'vendor', id });
    const can: Can = changes.length ? 'change' : reads.length ? 'read' : isOpen ? 'open' : 'none';
    const items = (itemsAt.get(placeKey({ kind: 'vendor', id })) ?? []).filter((item) => isWanted(item) && (item.about === 'clients' || item.about === 'both'))
      .sort((a, b) => SENSITIVITIES.indexOf(b.sensitivity) - SENSITIVITIES.indexOf(a.sensitivity) || a.dataType.localeCompare(b.dataType));
    return { vendor, group: groupOf(vendor), category: categoryOf(has, can), has, can, items, changes, reads };
  }).sort((a, b) => sensitivityOf(b) - sensitivityOf(a) || a.vendor.name.localeCompare(b.vendor.name));
}
/** That of the most sensitive data that it keeps, as a number. -1: it keeps none of it. */
const sensitivityOf = ({ items }: ClientsRow) => (items[0] ? SENSITIVITIES.indexOf(items[0].sensitivity) : -1);

/** The kinds of data that are recorded and could be our clients', each once. The value is for `Wanted`. */
export const kindsOf = (dataItems: readonly DataItem[]): { value: string; text: string }[] =>
  [...new Map(dataItems.filter(({ about }) => about !== 'us').map(({ dataType }) => [fold(dataType), dataType] as const)).entries()].map(([value, text]) => ({ value, text })).sort((a, b) => a.text.localeCompare(b.text));

/** A row of the page: a group and a category. It stands in the address, so it has no names. */
export type RowId = `${Group}.${Category}`;
export const rowIdOf = (value: unknown): RowId | undefined => GROUPS.flatMap((group) => CATEGORIES.map((category): RowId => `${group}.${category}`)).find((id) => id === value);
