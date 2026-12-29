import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import type { MapAnswer, RecordEntity, SourceReport } from '../../shared/api.ts';
import { byHighestAccess, groupByEach, systemsOf, vendorsOf } from '../../shared/ends.ts';
import type { NeverHidden } from '../../shared/graph.ts';
import { LISTED, connectionReport, differingFrom, doubtedStatus, levelsIn, neverHidden } from '../../shared/reported.ts';
import { type Reach, reachesOf } from '../../shared/reach.ts';
import { type Group, type Ties, groupOf, isDisputed, ranksOf, tiesOf } from '../../shared/relationship.ts';
import type { ApiProblem } from './api.ts';
import { NOT_RECORDED } from '../../shared/format.ts';
import { type Saved, archivedQuery, mapQuery, savedQuery } from './queries.ts';

export type Vendor = MapAnswer['vendors'][number];
export type VendorUse = MapAnswer['vendorUses'][number];
export type System = MapAnswer['systems'][number];
export type Connection = MapAnswer['connections'][number];
export type DataItem = MapAnswer['dataItems'][number];

/** A vendor or system that another record refers to. `name` is missing if the record isn't loaded. */
export type End = { entity: 'vendor' | 'system'; id: string; name?: string | undefined; archived: boolean };

/** The map, arranged so that a page finds its records without searching for them. */
export type Records = {
  vendors: Map<string, Vendor>;
  systems: Map<string, System>;
  connections: Map<string, Connection>;
  usesOfVendor: Map<string, VendorUse[]>;
  systemsOfVendor: Map<string, System[]>;
  /** Highest access level first, then those of the vendors that we use or sell. A higher level that a source reports counts as the level. */
  connectionsOfVendor: Map<string, Connection[]>;
  connectionsOfSystem: Map<string, Connection[]>;
  dataOfVendor: Map<string, DataItem[]>;
  dataOfSystem: Map<string, DataItem[]>;
  /** What sources report that differs from these records. Read it with reportsAbout. */
  reportsOf: Map<string, SourceReport[]>;
  /** The IDs of the connections that a source reports something else about. */
  doubted: ReadonlySet<string>;
  /** Those that a source reports another status for. */
  doubtedStatus: ReadonlySet<string>;
  /** What the switches of a chart never hide. */
  neverHidden: NeverHidden;
  /** The vendor of each system. */
  ownerOf: ReadonlyMap<string, string | null>;
  /** What a vendor or a system is connected to, holds and can access. Only current records count. */
  reachOf: (kind: 'vendor' | 'system', id: string) => Reach;
};

/** Without the archived ones. */
export const current = <T extends { archived: 0 | 1 }>(records: T[] = []): T[] => records.filter(({ archived }) => !archived);
const byId = <T extends { id: string }>(records: T[]) => new Map(records.map((record) => [record.id, record]));
const listOf = (id: string | null) => (id === null ? [] : [id]);

/** Where a map has the records of each kind. */
export const LIST_OF = { vendor: 'vendors', vendor_use: 'vendorUses', system: 'systems', connection: 'connections', data_item: 'dataItems' } as const satisfies { [E in RecordEntity]: keyof MapAnswer };
/** When the current and the archived records had last loaded. */
type LoadedAt = { 0: number; 1: number };

/**
 * One list out of both maps. They load on their own, so a record that was just archived or restored
 * can be in both, or in neither. The highest version counts. What this person saved fills in until
 * the list that has to have it has loaded again.
 */
function latest<E extends RecordEntity>(entity: E, maps: MapAnswer[], saved: Saved[], loadedAt: LoadedAt): MapAnswer[(typeof LIST_OF)[E]] {
  const found = new Map<string, Saved['record']>();
  for (const record of maps.flatMap((map) => map[LIST_OF[entity]] as object[] as Saved['record'][])) {
    if (!((found.get(record.id)?.version ?? 0) >= record.version)) found.set(record.id, record);
  }
  for (const { record, counts, loadedAt: before } of saved.filter((entry) => entry.entity === entity)) {
    const copy = found.get(record.id);
    if (copy ? copy.version < record.version : before === loadedAt[record.archived]) found.set(record.id, { ...(copy ?? { counts }), ...record });
  }
  return [...found.values()] as object[] as MapAnswer[(typeof LIST_OF)[E]];
}

const keyOf = ({ entity, entityId }: Pick<SourceReport, 'entity' | 'entityId'>) => `${entity}/${entityId}`;
/** The newest of each source and field. A record that was just archived or restored can have its reports in both maps. */
function newestReports(maps: MapAnswer[]): SourceReport[] {
  const found = new Map<string, SourceReport>();
  for (const report of maps.flatMap((map) => map.reports)) {
    const key = JSON.stringify([keyOf(report), report.field, report.source]);
    if (!((found.get(key)?.observedAt ?? '') >= report.observedAt)) found.set(key, report);
  }
  return [...found.values()];
}

export function toRecords(maps: MapAnswer[], saved: Saved[] = [], loadedAt: LoadedAt = { 0: 0, 1: 0 }): Records {
  const all = <E extends RecordEntity>(entity: E) => latest(entity, maps, saved, loadedAt);
  const systems = byId(all('system'));
  const vendors = byId(all('vendor'));
  const uses = all('vendor_use');
  const stored = all('connection');
  // With the records as they are shown here: one that was just saved can agree now, or no longer agree.
  const recordOf = { vendor: vendors, vendor_use: byId(uses), connection: byId(stored) };
  const reports = differingFrom(newestReports(maps), ({ entity, entityId }) => recordOf[entity].get(entityId));
  const reportsOf = Map.groupBy(reports, keyOf);
  const connections = stored.sort(byHighestAccess(({ id }) => levelsIn(reportsOf.get(`connection/${id}`) ?? []), ranksOf(vendors.values())));
  const items = all('data_item');
  const ownerOf = new Map([...systems.values()].map((system) => [system.id!, system.vendorId]));
  const statuses = doubtedStatus(reports);
  return {
    ownerOf,
    reachOf: reachesOf({ vendors: [...vendors.values()], systems: current([...systems.values()]), connections: current(connections), dataItems: current(items) }, statuses),
    vendors,
    systems,
    connections: byId(connections),
    usesOfVendor: Map.groupBy(uses, (use) => use.vendorId),
    systemsOfVendor: groupByEach([...systems.values()], (system) => listOf(system.vendorId)),
    connectionsOfVendor: groupByEach(connections, (c) => vendorsOf(c, ownerOf)),
    connectionsOfSystem: groupByEach(connections, systemsOf),
    dataOfVendor: groupByEach(items, (item) => listOf(item.vendorId)),
    dataOfSystem: groupByEach(items, (item) => listOf(item.systemId)),
    reportsOf, doubtedStatus: statuses, neverHidden: neverHidden(reports.filter(({ entity }) => entity === 'connection')), doubted: new Set(reports.flatMap(({ entity, entityId }) => (entity === 'connection' ? [entityId] : []))),
  };
}

export function endOf(records: Records | undefined, entity: End['entity'], id: string): End {
  const record = (entity === 'vendor' ? records?.vendors : records?.systems)?.get(id);
  return { entity, id, name: record?.name, archived: record?.archived === 1 };
}
/** The name of an end in text. */
export const nameOfEnd = (end: End): string => `${end.name ?? end.id}${end.archived ? ' (archived)' : ''}`;
/** `group` is what the vendor is to us, if its record is loaded. */
export type Ends = { vendor: End; from: End; to: End; group: Group | undefined };
export const endsOf = (records: Records | undefined, c: Connection): Ends => {
  // The database makes sure that each end has one of the two. If that ever fails, the page must still open.
  const end = (vendorId: string | null, systemId: string | null): End => (systemId !== null ? endOf(records, 'system', systemId)
    : vendorId !== null ? endOf(records, 'vendor', vendorId) : { entity: 'system', id: '', name: NOT_RECORDED, archived: false });
  const provider = records?.vendors.get(c.vendorId);
  return { group: provider && groupOf(provider), vendor: endOf(records, 'vendor', c.vendorId), from: end(c.fromVendorId, c.fromSystemId), to: end(c.toVendorId, c.toSystemId) };
};
/** What sources report about a record that differs from it. */
export const reportsAbout = (records: Records | undefined, entity: SourceReport['entity'], id: string): SourceReport[] => records?.reportsOf.get(`${entity}/${id}`) ?? [];
/** What a source reports about a field of a connection, in words. */
export type CardReport = { field: string } & ReturnType<typeof connectionReport>;
/** For the card of a connection, in the order of its fields. */
export function cardReports(records: Records | undefined, c: Connection, reports = reportsAbout(records, 'connection', c.id!)): CardReport[] {
  const { from, to } = endsOf(records, c);
  const nameOf = (kind: End['entity'], id: string | null) => (id === null ? NOT_RECORDED : nameOfEnd(endOf(records, kind, id)));
  const place = ({ field }: { field: string }) => (LISTED.connection as readonly string[]).indexOf(field);
  return reports.toSorted((a, b) => place(a) - place(b)).map((report) => ({ field: report.field, ...connectionReport(report, { from: nameOfEnd(from), to: nameOfEnd(to) }, nameOf) }));
}
/** True if a connection refers to a record that isn't loaded. The map leaves out archived ones. */
export const hasUnknownEnd = (records: Records, connections: Connection[] = []) =>
  connections.some((c) => {
    const { vendor, from, to } = endsOf(records, c);
    return [vendor, from, to].some((end) => end.name === undefined);
  });

/**
 * True if only archived records that aren't loaded tell which vendors some records belong to: a connection to an
 * archived system also belongs to that system's vendor, and so does the data in it.
 */
export const hasUnknownTies = (records: Records): boolean =>
  hasUnknownEnd(records, [...records.connections.values()]) || [...records.dataOfSystem.keys()].some((id) => !records.systems.has(id));

/** What we have with a vendor. `isComplete` is false if hasUnknownTies. The caller asks that once for all vendors. */
export const tiesOfVendor = (records: Records, vendor: Vendor, isComplete: boolean): Ties => {
  const id = vendor.id!;
  const systems = records.systemsOfVendor.get(id) ?? [];
  return tiesOf({
    connections: records.connectionsOfVendor.get(id) ?? [], systems, contracts: records.usesOfVendor.get(id) ?? [],
    data: [...(records.dataOfVendor.get(id) ?? []), ...systems.flatMap((system) => records.dataOfSystem.get(system.id!) ?? [])],
    doubted: records.doubtedStatus, isDisputed: isDisputed(vendor, reportsAbout(records, 'vendor', id)),
  }, isComplete);
};

/** The IDs of the organizations that any loaded record belongs to. Nothing gives a list of them. */
export const orgsOf = (records: Records): string[] =>
  [...new Set([...records.connections.values(), ...[records.usesOfVendor, records.dataOfVendor, records.dataOfSystem].flatMap((groups) => [...groups.values()].flat())].map((record) => record.orgId))].sort();

export type RecordsState = {
  /** There as soon as the current records are. It has the archived ones once `archived` is 'loaded'. */
  data: Records | undefined;
  collected: string | null | undefined;
  error: ApiProblem | null;
  onRetry: () => void;
  archived: 'not-needed' | 'loading' | 'failed' | 'loaded';
  onRetryArchived: () => void;
};

/** The records, and the archived ones too if `needsArchived` says so. It gets the current ones, to see whether they are enough. */
export function useRecords(needsArchived: (current: Records) => boolean): RecordsState {
  const map = useQuery(mapQuery);
  const { data: saved } = useQuery(savedQuery);
  // Whether the archived ones have loaded again counts also while this page doesn't need them.
  const { dataUpdatedAt: archivedAt } = useQuery({ ...archivedQuery, enabled: false });
  const mapAt = map.dataUpdatedAt;
  const arrange = useCallback((...maps: MapAnswer[]) => toRecords(maps, saved, { 0: mapAt, 1: archivedAt }), [saved, mapAt, archivedAt]);
  const current = useMemo(() => map.data && arrange(map.data), [map.data, arrange]);
  const needed = current !== undefined && needsArchived(current);
  const old = useQuery({ ...archivedQuery, enabled: needed });
  const data = useMemo(() => (needed && map.data && old.data ? arrange(map.data, old.data) : current), [needed, map.data, old.data, current, arrange]);
  return {
    data, collected: map.data?.collected, error: map.error, onRetry: () => void map.refetch(),
    archived: !needed ? 'not-needed' : old.data ? 'loaded' : old.error ? 'failed' : 'loading', onRetryArchived: () => void old.refetch(),
  };
}
