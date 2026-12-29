import { type End, type GraphLine, type GraphNode, type MapData, NO_END, around, fromOf, nodeId, toOf, turned } from './graph.ts';
import type { AccessLevel } from './format.ts';
import type { OrdinaryRow } from './model.ts';
import { type Reach, allows, endsAt, holdingOf } from './reach.ts';
import { fold } from './search.ts';
import { ACCESS_LEVELS, SENSITIVITIES } from './values.ts';

// What a breach of one vendor or system can mean: which data to treat as exposed, what to turn off first, and where someone
// could go next. All of it follows from what is recorded, and nothing here says that something is safe. The page has the words.

type Connection = Pick<OrdinaryRow<'connection'>,
  'id' | 'vendorId' | 'fromVendorId' | 'fromSystemId' | 'toVendorId' | 'toSystemId' | 'flow' | 'dataTypes' | 'accessLevel' | 'accessBy' | 'status'>;
type Item = Pick<OrdinaryRow<'data_item'>, 'id' | 'vendorId' | 'systemId' | 'dataType' | 'contents' | 'sensitivity' | 'about'>;
/** Only current records. `ownerOf` also has the archived systems, because a current connection can still end at one. */
export type BreachData<C extends Connection = Connection, I extends Item = Item> = {
  connections: readonly C[]; dataItems: readonly I[]; ownerOf: ReadonlyMap<string, string | null>;
  /** The IDs of the connections that a source reports another status for. One of those may work, whatever is recorded. */
  doubted: ReadonlySet<string>;
  /** The levels that sources report for a connection. */
  levelsOf: (id: string) => readonly AccessLevel[];
  reachOf: (kind: End['kind'], id: string) => Reach;
};

/**
 * What the breached one has to do with a connection. acts: it has the access. may: nobody has said which end has it.
 * provides: it is at neither end, but the connection is its product, so its rights there aren't known. acted-on: only the
 * other end has access. own: both ends belong to it.
 */
export type Role = 'acts' | 'may' | 'provides' | 'acted-on' | 'own';
export function roleOf(c: Connection, center: End, ownerOf: BreachData['ownerOf']): Role {
  const { isFrom, isTo } = endsAt(c, center.kind, center.id, ownerOf);
  if (isFrom && isTo) return 'own';
  if (!isFrom && !isTo) return 'provides';
  return ({ has: 'acts', may: 'may', no: 'acted-on' } as const)[holdingOf(c, isFrom, isTo)];
}
/** The ends that don't belong to the breached one. */
const farEnds = (c: Connection, center: End, ownerOf: BreachData['ownerOf']): End[] => {
  const { isFrom, isTo } = endsAt(c, center.kind, center.id, ownerOf);
  return [...(isFrom ? [] : [fromOf(c)]), ...(isTo ? [] : [toOf(c)])];
};
const keyOf = ({ kind, id }: End) => nodeId(kind, id);
const once = (ends: End[]) => [...new Map(ends.map((end) => [keyOf(end), end])).values()];
export const isRecorded = ({ id }: End): boolean => id !== NO_END.id;

const higher = (a: AccessLevel, b: AccessLevel) => (ACCESS_LEVELS.indexOf(a) <= ACCESS_LEVELS.indexOf(b) ? a : b);
/** The highest of the recorded level and those that sources report: nobody can wait for a correction. */
const levelOf = (c: Connection, { levelsOf }: Pick<BreachData, 'levelsOf'>) => levelsOf(c.id!).reduce(higher, c.accessLevel);
const works = (c: Connection, { doubted }: Pick<BreachData, 'doubted'>) => c.status !== 'disabled' || doubted.has(c.id!);

/** Data that opens other things. Turning off a connection doesn't stop someone who has it. */
export const isSecret = (text: string | null): boolean => text !== null && /passw|passphrase|credential|\bsecrets?\b|api key|private key|recovery code|\btokens?\b/i.test(text);
const holdsSecret = ({ dataType, contents }: Item) => isSecret(dataType) || isSecret(contents);

const itemsAt = <I extends Item>({ dataItems, ownerOf }: Pick<BreachData<Connection, I>, 'dataItems' | 'ownerOf'>, { kind, id }: End): I[] =>
  dataItems.filter(({ vendorId, systemId }) => (kind === 'system' ? systemId === id : systemId === null ? vendorId === id : ownerOf.get(systemId) === id));

/** Where someone could go from a place. The level is sign-in if people sign in there with that place. */
export type Onward = { end: End; level: AccessLevel; /** False if nobody has said which end has the access. */ isSure: boolean };
/** Why nothing is listed after a connection. None of them means that it is safe. */
export type Stop = 'off' | 'own' | 'reads' | 'reads-secrets' | 'signs-in' | 'signs-in-with-it' | 'acted-on' | 'no-end' | 'no-access' | 'nothing';
export type Step<C extends Connection = Connection, I extends Item = Item> = {
  connection: C; role: Role; ends: End[];
  /** The kinds of data at those ends. */
  data: I[];
} & ({ next: Onward[]; stop?: never } | { stop: Stop; next?: never });

const CAN_GO = ['acts', 'may', 'provides'];
const byLevel = (a: { level: AccessLevel }, b: { level: AccessLevel }) => ACCESS_LEVELS.indexOf(a.level) - ACCESS_LEVELS.indexOf(b.level);
/** One entry for each place, with the highest level that leads there. */
function merged(all: Onward[]): Onward[] {
  const found = new Map<string, Onward>();
  for (const one of all) {
    const before = found.get(keyOf(one.end));
    found.set(keyOf(one.end), before ? { end: one.end, level: higher(before.level, one.level), isSure: before.isSure || one.isSure } : one);
  }
  return [...found.values()].sort(byLevel);
}

/** What someone who controls a place could reach from there, other than the breached one, where they are already. */
function onwardFrom(place: End, center: End, data: BreachData): Onward[] {
  const isCenter = ({ kind, id }: End) => (kind === center.kind && id === center.id) || (center.kind === 'vendor' && kind === 'system' && data.ownerOf.get(id) === center.id);
  const isPart = (c: Connection) => {
    const { isFrom, isTo } = endsAt(c, place.kind, place.id, data.ownerOf);
    return isFrom || isTo || (place.kind === 'vendor' && c.vendorId === place.id);
  };
  return merged(data.connections.filter((c) => works(c, data) && isPart(c)).flatMap((c) => {
    const role = roleOf(c, place, data.ownerOf);
    const level = levelOf(c, data);
    // Who signs people in with a place trusts what that place says about them. The place itself gets nothing by it.
    if (level === 'sign-in' ? role !== 'acted-on' && role !== 'may' : !CAN_GO.includes(role)) return [];
    return farEnds(c, place, data.ownerOf).filter((end) => !isCenter(end)).map((end) => ({ end, level, isSure: role !== 'may' && role !== 'provides' }));
  }));
}

function stepOf<C extends Connection, I extends Item>(c: C, center: End, data: BreachData<C, I>, onwardOf: (place: End) => Onward[]): Step<C, I> {
  const role = roleOf(c, center, data.ownerOf);
  const ends = once(farEnds(c, center, data.ownerOf));
  const step = { connection: c, role, ends, data: ends.flatMap((end) => itemsAt(data, end)) };
  if (!works(c, data)) return { ...step, stop: 'off' };
  if (role === 'own') return { ...step, stop: 'own' };
  const can = allows(levelOf(c, data));
  if (can === 'none') return { ...step, stop: role === 'acts' || role === 'provides' ? 'signs-in' : 'signs-in-with-it' };
  if (role === 'acted-on') return { ...step, stop: 'acted-on' };
  if (can === 'read') return { ...step, stop: step.data.some(holdsSecret) ? 'reads-secrets' : 'reads' };
  const known = ends.filter(isRecorded);
  const next = merged(known.flatMap(onwardOf));
  if (next.length) return { ...step, next };
  return { ...step, stop: !known.length ? 'no-end' : known.length === ends.length && known.every(({ kind, id }) => data.reachOf(kind, id).access === 'no') ? 'no-access' : 'nothing' };
}

/** A kind of data that comes through connections. Whether a copy is kept is another question. */
export type Received = { type: string; ends: End[]; /** False if nobody has confirmed that it moves this way. */ isSure: boolean; /** Only disabled connections brought it. */ isOff: boolean };
/** A kind of data in other places. */
export type Reachable<I extends Item = Item> = { type: string; items: { item: I; end: End }[]; can: 'change' | 'read' | 'unknown' };
/** A place to check after those that are connected directly. */
export type Possible = Onward & { through: End[]; isDirect: boolean };
export type Breach<C extends Connection = Connection, I extends Item = Item> = {
  kept: I[]; received: Received[]; reachable: Reachable<I>[];
  /** The places that it can reach and that have no kind of data recorded, unless someone recorded that they hold none. */
  notListed: End[];
  hasSecrets: boolean;
  /** What works or may work, the most powerful first: what it can do comes before what others can do to it. */
  live: Step<C, I>[]; off: Step<C, I>[];
  possible: Possible[];
};

const highestFirst = (a: Item, b: Item) => SENSITIVITIES.indexOf(b.sensitivity ?? 'public') - SENSITIVITIES.indexOf(a.sensitivity ?? 'public');
/** `connections` are those of the breached one, highest access first. `data` has all of them. */
export function breachOf<C extends Connection, I extends Item>(connections: readonly C[], center: End, data: BreachData<C, I>): Breach<C, I> {
  // Many connections can lead to one place.
  const found = new Map<string, Onward[]>();
  const onwardOf = (place: End) => found.get(keyOf(place)) ?? found.set(keyOf(place), onwardFrom(place, center, data)).get(keyOf(place))!;
  const steps = connections.map((c) => stepOf(c, center, data, onwardOf));
  const live = steps.filter(({ connection }) => works(connection, data)).sort((a, b) => Number(CAN_GO.includes(b.role)) - Number(CAN_GO.includes(a.role)));
  const kept = itemsAt(data, center).sort(highestFirst);

  const received = new Map<string, Received>();
  for (const { connection: c, role, ends } of steps) {
    if (role === 'own') continue;
    const { isTo } = endsAt(c, center.kind, center.id, data.ownerOf);
    const inward = isTo ? 'forward' : 'reverse';
    if (role !== 'provides' && c.flow !== inward && c.flow !== 'both' && c.flow !== 'unknown') continue;
    for (const type of c.dataTypes) {
      const before = received.get(fold(type));
      received.set(fold(type), {
        type: before?.type ?? type, ends: once([...(before?.ends ?? []), ...ends]),
        isSure: (before?.isSure ?? false) || (role !== 'provides' && c.flow !== 'unknown'), isOff: (before?.isOff ?? true) && !works(c, data),
      });
    }
  }

  // A place counts once, with the most that any connection allows there.
  const reached = merged(live.filter(({ role }) => CAN_GO.includes(role)).flatMap(({ connection: c, role, ends }) => ends.map((end) => ({ end, level: levelOf(c, data), isSure: role === 'acts' }))))
    .filter(({ level }) => level !== 'sign-in');
  const reachable = new Map<string, Reachable<I>>();
  for (const { end, level } of reached) {
    for (const item of itemsAt(data, end)) {
      const can = allows(level) as Reachable['can'];
      const before = reachable.get(fold(item.dataType));
      if (before) before.items.push({ item, end });
      else reachable.set(fold(item.dataType), { type: item.dataType, items: [{ item, end }], can });
    }
  }

  const direct = new Set(live.filter(({ role }) => CAN_GO.includes(role)).flatMap(({ ends }) => ends.map(keyOf)));
  const possible = new Map<string, Possible>();
  for (const { connection, next } of live) {
    if (!next) continue;
    for (const end of farEnds(connection, center, data.ownerOf).filter(isRecorded)) {
      for (const one of onwardOf(end)) {
        const before = possible.get(keyOf(one.end));
        possible.set(keyOf(one.end), {
          end: one.end, level: before ? higher(before.level, one.level) : one.level, isSure: one.isSure || (before?.isSure ?? false),
          through: once([...(before?.through ?? []), end]), isDirect: direct.has(keyOf(one.end)),
        });
      }
    }
  }
  return {
    kept, received: [...received.values()].sort((a, b) => Number(a.isOff) - Number(b.isOff) || b.ends.length - a.ends.length),
    reachable: [...reachable.values()].map((one) => ({ ...one, items: one.items.toSorted((a, b) => highestFirst(a.item, b.item)) })).sort((a, b) => highestFirst(a.items[0]!.item, b.items[0]!.item)),
    notListed: reached.map(({ end }) => end).filter((end) => !itemsAt(data, end).length && (!isRecorded(end) || data.reachOf(end.kind, end.id).holds !== 'no')),
    hasSecrets: [...kept, ...reached.flatMap(({ end }) => itemsAt(data, end))].some(holdsSecret) || [...received.keys()].some(isSecret),
    live, off: steps.filter(({ connection }) => !works(connection, data)),
    possible: [...possible.values()].sort(byLevel),
  };
}

/** One connection in the flowchart. `line` is drawn as the line of any chart is, from the breached one to the other box. */
export type ChartLink = { id: string; line: GraphLine; /** The end that isn't the box: the breached one, one of its systems, or for a connection between two others the other of them. */ near: End; role: Role };
/** One row of the flowchart: a box, with every connection that leads there. */
export type ChartRow = { node: GraphNode; links: ChartLink[] };
/**
 * The breached one and all that it connects to, with an arrow for each connection. A chart elsewhere has one line for each pair
 * of boxes, whose color hides the lower levels. Nothing is left out: not what is disabled, and not what only signs people in.
 */
export function chartOf(map: MapData, center: End): { center: ChartRow; rows: ChartRow[] } {
  const graph = around(map, center, { signInOnly: true, disabled: true });
  const connectionOf = new Map(map.connections.map((c) => [c.id!, c]));
  const ownerOf = new Map(map.systems.map((s) => [s.id!, s.vendorId]));
  const middle = graph.nodes[0]!;
  const linksOf = (node: GraphNode) => graph.lines.filter((line) => line.b === node.id).flatMap((line) => line.connectionIds.map((id): ChartLink => {
    const c = connectionOf.get(id)!;
    const isTo = keyOf(toOf(c)) === node.id;
    const flow = node === middle || isTo ? c.flow : turned(c.flow);
    return {
      id, role: roleOf(c, center, ownerOf), near: isTo || node === middle ? fromOf(c) : toOf(c),
      line: { id: `${line.id}/${id}`, a: line.a, b: line.b, connectionIds: [id], disabled: Number(c.status === 'disabled'), hidden: 0, hiddenInUse: 0, level: c.accessLevel, flow, hasUnknownFlow: flow === 'unknown', dataTypes: [...c.dataTypes] },
    };
  }));
  return { center: { node: middle, links: linksOf(middle) }, rows: graph.nodes.slice(1).map((node) => ({ node, links: linksOf(node) })) };
}
