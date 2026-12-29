import { byAccess, groupByEach, vendorsOf } from './ends.ts';
import type { OrdinaryRow } from './model.ts';
import { type Facts, type Group, groupOf, rankOf } from './relationship.ts';
import { fold } from './search.ts';
import { type Answers, type Reach, reachesOf } from './reach.ts';
import { ACCESS_LEVELS, type FLOWS } from './values.ts';

// The boxes and lines of a chart, for the app and for paper. Everything here is pure: no page, no clock.

type AccessLevel = (typeof ACCESS_LEVELS)[number];
type Flow = (typeof FLOWS)[number];
type Vendor = Pick<OrdinaryRow<'vendor'>, 'id' | 'name' | Answers> & Facts;
type System = Pick<OrdinaryRow<'system'>, 'id' | 'name' | 'vendorId' | Answers>;
type Connection = Pick<OrdinaryRow<'connection'>,
  'id' | 'name' | 'vendorId' | 'fromVendorId' | 'fromSystemId' | 'toVendorId' | 'toSystemId' | 'flow' | 'dataTypes' | 'accessLevel' | 'accessBy' | 'status'>;
/** `counts` is newest first. */
type DataItem = Pick<OrdinaryRow<'data_item'>, 'vendorId' | 'systemId'> & { counts: readonly { count: number }[] };

/**
 * What a chart is made of. A MapAnswer fits. It names only the fields that a chart may use, so that
 * no other field can end up in one. All that is given counts, archived or not: the caller leaves out
 * what the page doesn't show.
 */
export type MapData = { systems: readonly System[]; vendors: readonly Vendor[]; connections: readonly Connection[]; dataItems: readonly DataItem[];
  /** The IDs that a switch never hides, although it goes by what is recorded: a source reports more access, or that it may work. */
  neverHidden: NeverHidden;
};
export type NeverHidden = Record<keyof Switches, ReadonlySet<string>>;

export interface GraphNode {
  id: string; kind: 'vendor' | 'system'; recordId: string;
  /** The ID if the record isn't in the map. */
  name: string;
  /** How many kinds of data it holds. A vendor also holds what its systems hold. */
  dataItems: number;
  /** All of its records by the newest count of each kind of data, or null if a kind has no count. */
  records: number | null;
  /** What the vendor is to us. Null for a system, and for a vendor whose record isn't in the map. */
  group: Group | null;
  /** What it is connected to, holds and can access. A vendor counts with its systems. Null for a record that isn't in the map. */
  reach: Reach | null;
}
/** All connections between two boxes. `a` and `b` are the same for a box that is connected to itself. */
export interface GraphLine {
  id: string; a: string; b: string;
  /** Highest access first, and the disabled ones after all others. */
  connectionIds: string[];
  /** How many of them are disabled. Those don't count for `level`, `flow` and `hasUnknownFlow`, unless all are. */
  disabled: number;
  /** How many more connections these boxes have that the switches hide. They count for nothing else here. */
  hidden: number;
  /** How many of the hidden ones aren't disabled, or may not be. */
  hiddenInUse: number;
  level: AccessLevel;
  /** forward: data moves from `a` to `b`. unknown: nothing is known about any of them. */
  flow: Flow;
  /** The direction of one or more isn't known. `flow` can still have the direction of the others. */
  hasUnknownFlow: boolean;
  dataTypes: string[];
}
export interface Graph {
  nodes: GraphNode[]; lines: GraphLine[];
  /** Connections that were left out. One that is disabled and signs in only counts as disabled, until those are shown. */
  hidden: { signInOnly: number; disabled: number };
}
/** Which connections to draw as well. */
export type Switches = { signInOnly: boolean; disabled: boolean };
export type End = { kind: GraphNode['kind']; id: string };

export const nodeId = (kind: GraphNode['kind'], id: string): string => `${kind}:${id}`;
/** Stands for an end that isn't recorded. No record can have this ID. */
export const NO_END: End = { kind: 'system', id: '?' };

const endOf = (vendorId: string | null, systemId: string | null): End =>
  (systemId !== null ? { kind: 'system', id: systemId } : vendorId !== null ? { kind: 'vendor', id: vendorId } : NO_END);
type Ends = Pick<Connection, 'fromVendorId' | 'fromSystemId' | 'toVendorId' | 'toSystemId'>;
export const fromOf = (c: Ends) => endOf(c.fromVendorId, c.fromSystemId);
export const toOf = (c: Ends) => endOf(c.toVendorId, c.toSystemId);

export const turned = (flow: Flow): Flow => (flow === 'forward' ? 'reverse' : flow === 'reverse' ? 'forward' : flow);
/** What is known counts for more than what isn't. */
const joined = (a: Flow, b: Flow): Flow => (a === b || b === 'unknown' ? a : a === 'unknown' ? b : 'both');

/** True if none of the connections that the line shows is in use. Others can be hidden. */
export const showsOnlyDisabled = (line: GraphLine): boolean => line.disabled === line.connectionIds.length;
/** True if no connection between its boxes is in use, the hidden ones included. */
export const isLineOff = (line: GraphLine): boolean => showsOnlyDisabled(line) && line.hiddenInUse === 0;
/**
 * True if all that the line shows is disabled, but a hidden connection is in use. Draw such a line and
 * its label in neutral gray: in the color of its level, it would look like access that works. It isn't
 * dashed, because something between its boxes still works.
 */
export const isLineNeutral = (line: GraphLine): boolean => showsOnlyDisabled(line) && line.hiddenInUse > 0;

/** Not localeCompare, whose order can differ between the Worker and a browser. */
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byName = (a: GraphNode, b: GraphNode) => compare(fold(a.name), fold(b.name)) || compare(a.id, b.id);

/** A connection whose status isn't known may work, so it counts as one that does. */
const isDisabled = (c: Connection) => c.status === 'disabled';

/**
 * Which switch hides a connection, if one does. One that is disabled and signs in only is for the
 * switch of the disabled ones, until those are shown.
 */
export function hiddenBy(c: Pick<Connection, 'id' | 'status' | 'accessLevel'>, o: Switches, { signInOnly, disabled }: NeverHidden): keyof Switches | undefined {
  if (!o.disabled && c.status === 'disabled' && !disabled.has(c.id!)) return 'disabled';
  return !o.signInOnly && c.accessLevel === 'sign-in' && !signInOnly.has(c.id!) ? 'signInOnly' : undefined;
}

/** Leaves out what the switches hide, and counts it. Puts what lines need first in front. */
function pick(connections: Connection[], o: Switches, never: NeverHidden): { shown: Connection[]; left: Connection[]; hidden: Graph['hidden'] } {
  const hidden = { signInOnly: 0, disabled: 0 };
  const left: Connection[] = [];
  const shown = connections.filter((c) => {
    const key = hiddenBy(c, o, never);
    if (!key) return true;
    hidden[key]++;
    left.push(c);
    return false;
  });
  return { shown: shown.sort((a, b) => Number(isDisabled(a)) - Number(isDisabled(b)) || byAccess(a, b)), left, hidden };
}

/** Collects lines, one for each pair of boxes. Connections must come in the order that pick() gives them. */
function newLines() {
  const lines = new Map<string, GraphLine>();
  const add = (a: string, b: string, c: Connection, flow: Flow) => {
    const id = `${a}|${b}`;
    const line = lines.get(id);
    if (!line) {
      lines.set(id, { id, a, b, connectionIds: [c.id!], disabled: Number(isDisabled(c)), hidden: 0, hiddenInUse: 0, level: c.accessLevel, flow, hasUnknownFlow: flow === 'unknown', dataTypes: [...new Set(c.dataTypes)].sort(compare) });
      return;
    }
    // Those in use come first, so a line that starts with a disabled one has no other.
    if (!isDisabled(c) || showsOnlyDisabled(line)) {
      line.flow = joined(line.flow, flow);
      line.hasUnknownFlow ||= flow === 'unknown';
    }
    // Both ends of one connection can be the same box.
    if (!line.connectionIds.includes(c.id!)) {
      line.connectionIds.push(c.id!);
      line.disabled += Number(isDisabled(c));
    }
    line.dataTypes = [...new Set([...line.dataTypes, ...c.dataTypes])].sort(compare);
  };
  /** For what the switches hide, after all that they show. A pair with nothing else has no line, and only the counts for the page have it. */
  const hide = (c: Connection, pairs: Pair[]) => {
    // Both ends of one connection can be the same box.
    for (const id of new Set(pairs.map(([a, b]) => `${a}|${b}`))) {
      const line = lines.get(id);
      if (!line) continue;
      line.hidden++;
      line.hiddenInUse += Number(!isDisabled(c));
    }
  };
  return { lines, add, hide };
}
/** Two boxes, by ID, and which way the data moves between them. */
type Pair = [a: string, b: string, flow: Flow];

function newNodes(map: MapData): (end: End) => GraphNode {
  const names = { vendor: new Map(map.vendors.map((v) => [v.id, v.name])), system: new Map(map.systems.map((s) => [s.id, s.name])) };
  const groups = new Map(map.vendors.map((v) => [v.id, groupOf(v)]));
  const ownerOf = ownersOf(map);
  const reachOf = reachesOf(map, map.neverHidden.disabled);
  const held = groupByEach(map.dataItems, ({ vendorId, systemId }) => {
    const owner = systemId === null ? vendorId : ownerOf.get(systemId);
    return [...(systemId === null ? [] : [nodeId('system', systemId)]), ...(owner ? [nodeId('vendor', owner)] : [])];
  });
  return ({ kind, id: recordId }) => {
    const id = nodeId(kind, recordId);
    const items = held.get(id) ?? [];
    return {
      id, kind, recordId, name: recordId === NO_END.id ? 'Not recorded' : names[kind].get(recordId) ?? recordId, dataItems: items.length,
      records: items.length && items.every((item) => item.counts.length) ? items.reduce((sum, item) => sum + item.counts[0]!.count, 0) : null,
      group: kind === 'vendor' ? groups.get(recordId) ?? null : null, reach: names[kind].has(recordId) ? reachOf(kind, recordId) : null,
    };
  };
}
const ownersOf = (map: MapData) => new Map(map.systems.map((s) => [s.id!, s.vendorId]));

const isBetweenSystems = (c: Connection) => fromOf(c).kind === 'system' && toOf(c).kind === 'system';
/** How many connections the overview can't draw, because an end is a vendor. */
export const outsideOverview = (map: MapData): number => map.connections.filter((c) => !isBetweenSystems(c)).length;

/** Every system, and the lines between them. A system that a connection names and the map doesn't have is a box too. */
export function overview(map: MapData, o: Switches): Graph {
  const { shown, left, hidden } = pick(map.connections.filter(isBetweenSystems), o, map.neverHidden);
  const { lines, add, hide } = newLines();
  const nodeOf = newNodes(map);
  const nodes = new Map(map.systems.map((s) => nodeOf({ kind: 'system', id: s.id! })).map((node) => [node.id, node]));
  const pairOf = (c: Connection): Pair => {
    const [from, to] = [nodeId('system', fromOf(c).id), nodeId('system', toOf(c).id)];
    return from <= to ? [from, to, c.flow] : [to, from, turned(c.flow)];
  };
  for (const c of shown) {
    for (const node of [fromOf(c), toOf(c)].map(nodeOf)) if (!nodes.has(node.id)) nodes.set(node.id, node);
    const [a, b, flow] = pairOf(c);
    add(a, b, c, flow);
  }
  for (const c of left) hide(c, [pairOf(c)]);
  return { nodes: [...nodes.values()].sort(byName), lines: [...lines.values()].sort((x, y) => compare(x.id, y.id)), hidden };
}

/**
 * A system or a vendor, and all that it connects to: first our systems and the vendors that we use or sell, then the
 * vendors that aren't known, and last those marked as no concern of ours. In each part, the highest access comes first.
 * Each line starts at the center.
 *
 * The box of a vendor stands for its systems too, as its page does. If a vendor provides a connection
 * and is at neither end of it, that connection is on the lines to both of its ends: data leaves one and
 * reaches the other.
 */
export function around(map: MapData, center: End, o: Switches): Graph {
  const ownerOf = ownersOf(map);
  const isCenter = ({ kind, id }: End) => (kind === center.kind && id === center.id) || (center.kind === 'vendor' && kind === 'system' && ownerOf.get(id) === center.id);
  const concerns = (c: Connection) => (center.kind === 'vendor' ? vendorsOf(c, ownerOf).includes(center.id) : isCenter(fromOf(c)) || isCenter(toOf(c)));
  const { shown, left, hidden } = pick(map.connections.filter(concerns), o, map.neverHidden);
  const { lines, add, hide } = newLines();
  const nodeOf = newNodes(map);
  const middle = nodeOf(center);
  const nodes = new Map<string, GraphNode>();
  const pairsOf = (c: Connection): Pair[] => {
    const [from, to] = [fromOf(c), toOf(c)];
    if (isCenter(from) && isCenter(to)) return [[middle.id, middle.id, c.flow]];
    return ([[to, c.flow], [from, turned(c.flow)]] as const).flatMap(([end, flow]): Pair[] => (isCenter(end) ? [] : [[middle.id, nodeId(end.kind, end.id), flow]]));
  };
  for (const c of shown) {
    for (const node of [fromOf(c), toOf(c)].filter((end) => !isCenter(end)).map(nodeOf)) nodes.set(node.id, node);
    for (const [a, b, flow] of pairsOf(c)) add(a, b, c, flow);
  }
  for (const c of left) hide(c, pairsOf(c));
  const all = [...lines.values()];
  const level = (line: GraphLine) => ACCESS_LEVELS.indexOf(line.level);
  const nodeAt = (line: GraphLine) => nodes.get(line.b) ?? middle;
  const rank = (line: GraphLine) => {
    const node = nodeAt(line);
    return node === middle ? -1 : node.recordId !== NO_END.id && node.kind === 'system' ? 0 : rankOf(node.group ?? 'unknown');
  };
  all.sort((x, y) => rank(x) - rank(y) || level(x) - level(y) || byName(nodeAt(x), nodeAt(y)));
  return { nodes: [middle, ...all.map(nodeAt).filter((node) => node !== middle)], lines: all, hidden };
}
