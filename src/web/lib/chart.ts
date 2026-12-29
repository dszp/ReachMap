import type { GraphNode, MapData } from '../../shared/graph.ts';
import type { DataItem, Records, System } from './records.ts';

// What a chart in the app is drawn from. Its words are in shared/chart.ts.

/** What a chart is drawn from. Around a center, more systems only give names. The overview draws each one, so it gets those that the page shows. */
export function toMapData(records: Records, showsArchived: boolean, isOverview: boolean): MapData {
  const isShown = (record: { archived: 0 | 1 }) => showsArchived || !record.archived;
  const connections = [...records.connections.values()].filter(isShown);
  const isAtEnd = new Set(connections.filter((c) => c.fromVendorId === null && c.toVendorId === null).flatMap((c) => [c.fromSystemId, c.toSystemId]));
  return {
    vendors: [...records.vendors.values()],
    // A current connection from a system to an archived one still counts. Its box is marked.
    systems: [...records.systems.values()].filter((system) => !isOverview || isShown(system) || isAtEnd.has(system.id!)),
    connections, neverHidden: records.neverHidden,
    dataItems: [records.dataOfVendor, records.dataOfSystem].flatMap((groups) => [...groups.values()].flat()).filter(isShown),
  };
}

/** What a box holds: its own kinds of data, then those of a vendor's systems. */
export function heldBy(records: Records, { kind, recordId }: GraphNode, showsArchived: boolean): { item: DataItem; system?: System }[] {
  const shown = (items: DataItem[] = []) => items.filter((item) => showsArchived || !item.archived);
  if (kind === 'system') return shown(records.dataOfSystem.get(recordId)).map((item) => ({ item }));
  return [
    ...shown(records.dataOfVendor.get(recordId)).map((item) => ({ item })),
    ...(records.systemsOfVendor.get(recordId) ?? []).flatMap((system) => shown(records.dataOfSystem.get(system.id!)).map((item) => ({ item, system }))),
  ];
}

export const isArchivedNode = (records: Records, { kind, recordId }: GraphNode): boolean =>
  (kind === 'vendor' ? records.vendors : records.systems).get(recordId)?.archived === 1;
