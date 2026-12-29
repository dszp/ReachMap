import type { ExportedConnection, FlowchartAnswer } from './api.ts';
import { byAccessInUse } from './ends.ts';
import { fold } from './search.ts';
import { groupOf, ranksOf } from './relationship.ts';
import { GROUP_WORDS, doubtedAmong } from './chart.ts';
import { NOT_RECORDED, countOf, describe } from './format.ts';
import { FACTS } from './values.ts';
import { type Graph, type MapData, type Switches, around, hiddenBy, nodeId, outsideOverview, overview } from './graph.ts';
import { leftOutOf } from './left-out.ts';
import { MOVES, connectionReport, neverHidden } from './reported.ts';

// The charts of the printed flowchart: an overview, one for each system, and a list of what no chart can show.

export type PaperChart = {
  /** For choosing what to print. */
  id: string;
  /** What it is called where someone chooses, and on paper. */
  name: string; title: string;
  /** Null for the list of connections between vendors. */
  graph: Graph | null;
  centerId?: string;
  /** The same connections as in the chart. */
  connections: ExportedConnection[];
  /** Connections that someone could look for in the table, with the reason why they aren't in it. */
  notInTable: string[];
  leftOut: string[];
};
const ALL: Switches = { signInOnly: true, disabled: true };

const isBetweenVendors = (c: ExportedConnection) => c.fromSystemId === null && c.toSystemId === null;

/** What each column of the printed table shows. */
const SHOWN = {
  name: ['name'], orgId: ['orgId'], moves: MOVES, vendorId: ['vendorId'], accessLevel: ['accessLevel'], status: ['status'], turnOff: ['turnOff'],
} as const;
export type PaperColumn = keyof typeof SHOWN;
const ALL_SHOWN: readonly string[] = Object.values(SHOWN).flat();
/** The connections that a source reports something else about than paper shows, by ID. */
export const disagreeing = ({ reports }: Pick<FlowchartAnswer, 'reports'>): Set<string> => new Set(reports.filter(({ field }) => ALL_SHOWN.includes(field)).map(({ entityId }) => entityId));

/** `switches` can leave out sign-in-only and disabled connections. Each chart says how many of its own that are. Those that may work, as a source reports, stay. */
export function chartsOf(answer: FlowchartAnswer, switches: Switches): PaperChart[] {
  const { connections, systems } = answer;
  const byAccess = byAccessInUse(ranksOf(answer.vendors));
  const byId = new Map(connections.map((c) => [c.id, c]));
  const common = [...leftOutOf(answer.leftOut), 'The data, access detail, sign-in, owner, last use and last review of each connection', 'Contracts, contacts and notes'];
  const disagrees = disagreeing(answer);
  const map: MapData = { ...answer, neverHidden: neverHidden(answer.reports) };
  /** What the switches hide of `all`, for "Left out" and for above the table. */
  const hiddenIn = (all: ExportedConnection[]) => {
    return ([['signInOnly', 'sign-in-only', 'Sign-in-only connections'], ['disabled', 'disabled', 'Disabled connections']] as const).flatMap(([key, kind, name]) => {
      const hidden = all.filter((c) => hiddenBy(c, switches, map.neverHidden) === key);
      const doubted = hidden.filter(({ id }) => disagrees.has(id)).length;
      const text = `${countOf(hidden.length, `${kind} connection`)}${doubtedAmong(doubted)}`;
      return hidden.length ? [{ text, why: `${text}, because “${name}” was not chosen` }] : [];
    });
  };
  /** What a chart and its table have, of the connections that it has with every switch on. */
  const partsOf = (all: ExportedConnection[], notDrawn: string[] = []) => {
    const hidden = hiddenIn(all);
    return { connections: all.filter((c) => !hiddenBy(c, switches, map.neverHidden)).sort(byAccess), notInTable: [...hidden.map(({ why }) => why), ...notDrawn], leftOut: [...hidden.map(({ text }) => text), ...notDrawn, ...common] };
  };
  const connectionsOf = (graph: Graph) => [...new Set(graph.lines.flatMap((line) => line.connectionIds))].map((id) => byId.get(id)!);

  // Around a center, more systems only give names. The overview draws each one, so an archived one must be at a connection that it has.
  const atEnd = new Set(connections.filter((c) => c.fromSystemId !== null && c.toSystemId !== null).flatMap((c) => [c.fromSystemId, c.toSystemId]));
  const drawn: MapData = { ...map, systems: systems.filter((s) => !s.archived || atEnd.has(s.id)) };
  const outside = outsideOverview(map);
  const charts: PaperChart[] = [{
    id: 'overview', name: 'Overview of systems', title: 'Overview of systems', graph: overview(drawn, switches),
    ...partsOf(connectionsOf(overview(drawn, ALL)), outside ? [`${countOf(outside, 'connection')} with a vendor at one or both ends, which the overview doesn’t draw`] : []),
  }];
  const alone = systems.filter(({ id, archived }) => !archived && !around(map, { kind: 'system', id }, ALL).lines.length).length;
  if (alone) charts[0]!.leftOut.unshift(`A chart of their own for ${countOf(alone, 'system')} without connections`);
  for (const { id, name, archived } of systems.toSorted((a, b) => (fold(a.name) < fold(b.name) ? -1 : 1))) {
    const center = { kind: 'system' as const, id };
    const all = connectionsOf(around(map, center, ALL));
    if (!all.length) continue;
    charts.push({ id: `system-${id}`, name: `${name}${archived ? ' (archived)' : ''}`, title: `Connections of ${name}${archived ? ' (archived)' : ''}`, graph: around(map, center, switches), centerId: nodeId('system', id), ...partsOf(all) });
  }
  const others = connections.filter(isBetweenVendors);
  if (others.length) charts.push({ id: 'vendors', name: 'Connections between vendors', title: 'Connections between vendors', graph: null, ...partsOf(others) });
  return charts;
}

/** The name of a vendor or system by its ID, as the app shows it. */
function namesIn({ vendors, systems }: FlowchartAnswer): (kind: 'vendor' | 'system', id: string | null) => string {
  const records = { vendor: new Map(vendors.map((v) => [v.id, v])), system: new Map(systems.map((s) => [s.id, s])) };
  return (kind, id) => {
    const found = records[kind].get(id ?? '');
    return found ? `${found.name}${found.archived ? ' (archived)' : ''}` : id || NOT_RECORDED;
  };
}
/** What each vendor that provides one of these connections is to us, in the order of the ranks. The table of the connections has only the group beside each name. */
export function providersOf({ vendors }: FlowchartAnswer, connections: readonly ExportedConnection[]): { id: string; cells: string[] }[] {
  const rankOf = ranksOf(vendors);
  return vendors.filter(({ id }) => connections.some((c) => c.vendorId === id)).sort((a, b) => rankOf(a.id) - rankOf(b.id) || (fold(a.name) < fold(b.name) ? -1 : 1))
    .map((vendor) => ({ id: vendor.id, cells: [vendor.name, GROUP_WORDS[groupOf(vendor)], ...FACTS.map(([fact]) => describe(fact, vendor[fact]))] }));
}
/** The names at a connection. */
export function namesOf(answer: FlowchartAnswer): (c: ExportedConnection) => { from: string; to: string; provider: string; group: string } {
  const nameOf = namesIn(answer);
  const groups = new Map(answer.vendors.map((v) => [v.id, GROUP_WORDS[groupOf(v)]]));
  const end = (vendorId: string | null, systemId: string | null) => (systemId !== null ? nameOf('system', systemId) : nameOf('vendor', vendorId));
  return (c) => ({ from: end(c.fromVendorId, c.fromSystemId), to: end(c.toVendorId, c.toSystemId), provider: nameOf('vendor', c.vendorId), group: groups.get(c.vendorId) ?? '' });
}

/** What sources report that differs from a column of the table, in the words of the table. */
export function reportsOf(answer: FlowchartAnswer): (c: ExportedConnection, column: PaperColumn) => string[] {
  const byConnection = Map.groupBy(answer.reports, ({ entityId }) => entityId);
  const [nameOf, endsOf] = [namesIn(answer), namesOf(answer)];
  return (c, column) => (byConnection.get(c.id) ?? []).filter(({ field }) => (SHOWN[column] as readonly string[]).includes(field)).map((report) => connectionReport(report, endsOf(c), nameOf).text);
}
