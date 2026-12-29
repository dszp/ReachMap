import { ACCESS_LABELS, type AccessLevel, countOf, formatNumber, kindsOfData } from './format.ts';
import { type GraphLine, type GraphNode, isLineNeutral, isLineOff } from './graph.ts';
import { ACCESS_FACTS, CONNECTED_FACTS, HOLDS_FACTS, type SignKind } from './legend.ts';
import type { Point } from './layout.ts';
import type { OrdinaryRow } from './model.ts';
import { type Group, MARKED_LABELS, rankOf } from './relationship.ts';

// The words of a chart, on screen and on paper. Boxes and lines say everything that their color and arrows show.

/** Under the name of a vendor. "Marked as", because the chart shows a connection, and that is not what the mark says. */
export const GROUP_WORDS: Record<Group, string> = { ...MARKED_LABELS, unknown: 'Relationship not known yet' };
/** How a box looks. A vendor that we use or sell stands out, and one that is marked as no concern of ours is quieter. */
export const weightOf = ({ group }: GraphNode): 'strong' | 'normal' | 'quiet' => {
  const rank = group === null ? 1 : rankOf(group);
  return rank === 0 ? 'strong' : rank === 1 ? 'normal' : 'quiet';
};

const KINDS = { vendor: 'Vendor', system: 'System' };
/** The line under the name of a box: what the vendor is to us, or what kind of record it is. */
export const underName = (node: GraphNode): string => (node.group ? GROUP_WORDS[node.group] : KINDS[node.kind]);
/** Connected to, holds data and can access data, each with a line of its own in the box. Nothing for a record that isn't in the map. */
export function factsOf({ reach, dataItems, records }: GraphNode): { kind: Extract<SignKind, 'connected' | 'holds' | 'access'>; key: string; text: string }[] {
  if (!reach) return [];
  const held = reach.holds === 'yes' && dataItems ? (records === null ? `Holds ${kindsOfData(dataItems)}` : `Holds ${countOf(dataItems, 'kind')}, ${countOf(records, 'record')}`) : HOLDS_FACTS[reach.holds].name;
  return [
    { kind: 'connected', key: reach.connected, text: CONNECTED_FACTS[reach.connected].name }, { kind: 'holds', key: reach.holds, text: held }, { kind: 'access', key: reach.access, text: ACCESS_FACTS[reach.access].name },
  ];
}
const inSentence = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
export const nameOfNode = (node: GraphNode, isArchived: boolean): string =>
  [node.name, node.kind, node.group && inSentence(GROUP_WORDS[node.group]), ...factsOf(node).map(({ text }) => inSentence(text)), isArchived && 'archived'].filter(Boolean).join(', ');

/** Which signs of the legend a line has. */
export const flowSign = ({ flow }: Pick<GraphLine, 'flow'>): 'one' | 'both' | 'unknown' => (flow === 'forward' || flow === 'reverse' ? 'one' : flow);
export const lineSign = (line: GraphLine): 'on' | 'off' | 'neutral' => (isLineNeutral(line) ? 'neutral' : isLineOff(line) ? 'off' : 'on');

/** The levels as they read inside a sentence. */
const accessWords = (level: AccessLevel) => `${ACCESS_LABELS[level].toLowerCase()}${level === 'admin' ? ' access' : ''}`;

type Names = { a: string; b: string };
const SOME_UNKNOWN = 'some directions unknown';
/** The arrows show only what is known. This is for the rest. */
export const isPartlyUnknown = ({ flow, hasUnknownFlow }: GraphLine) => hasUnknownFlow && flow !== 'unknown';
/** Which way the data moves, by the names of both ends. */
export function routeOf(line: GraphLine, { a, b }: Names): string {
  const known = line.a === line.b ? `Within ${a}${line.flow === 'unknown' ? ', direction unknown' : ''}` : line.flow === 'forward' ? `${a} to ${b}` : line.flow === 'reverse' ? `${b} to ${a}`
    : `${a} and ${b}, ${line.flow === 'both' ? 'both ways' : 'direction unknown'}`;
  return isPartlyUnknown(line) ? `${known}, ${SOME_UNKNOWN}` : known;
}
/**
 * The same for a label, whose end can be cut off, so the names come last. `at` is the box that the label is
 * attached to, which needs no name there.
 */
export function shortRouteOf(line: GraphLine, { a, b }: Names, at: string | null): string {
  const start = isPartlyUnknown(line) ? 'Some directions unknown · ' : '';
  if (line.a === line.b) return line.flow === 'unknown' ? 'Direction unknown, with itself' : `${start}With itself`;
  const other = at === line.a ? b : a;
  if (line.flow === 'both') return start + (at ? `Both ways with ${other}` : `Both ways · ${a} and ${b}`);
  if (line.flow === 'unknown') return at ? `Direction unknown, with ${other}` : `Direction unknown · ${a} and ${b}`;
  if (at) return start + ((line.flow === 'forward') === (at === line.b) ? `From ${other}` : `To ${other}`);
  return start + (line.flow === 'forward' ? `${a} to ${b}` : `${b} to ${a}`);
}
const disabledOf = (disabled: number, total: number) => (!disabled ? '' : disabled < total ? `, ${formatNumber(disabled)} disabled` : total === 1 ? ', disabled' : ', all disabled');
/** How many connections a line shows, and how many of them are disabled. */
export const countOnLine = (line: GraphLine): string => `${countOf(line.connectionIds.length, 'connection')}${disabledOf(line.disabled, line.connectionIds.length)}`;
/** How many more the switches hide, or nothing. A status that isn't known counts as not disabled. "Disabled" never comes last on its own: read aloud, it would seem to be about the whole line. */
export function hiddenCount({ hidden, hiddenInUse }: GraphLine): string {
  if (!hidden) return '';
  const disabled = hidden - hiddenInUse;
  if (!disabled) return `${formatNumber(hidden)} more hidden, not disabled`;
  if (!hiddenInUse) return `${formatNumber(disabled)} disabled one${disabled === 1 ? '' : 's'} hidden`;
  return `${formatNumber(disabled)} disabled and ${formatNumber(hiddenInUse)} other${hiddenInUse === 1 ? '' : 's'} hidden`;
}
/** Stands in front of the first line of a label if a source disagrees with what the line shows, where it is never cut off. */
export const MARK = '* ';
/** `isDoubted` is true if a source disagrees with what is recorded about one of the connections that the line shows. */
export const nameOfLine = (line: GraphLine, names: Names, isDoubted: boolean): string =>
  [routeOf(line, names), accessWords(line.level), countOnLine(line), hiddenCount(line), isDoubted && 'a source disagrees'].filter(Boolean).join(', ');
/** Goes after a number of connections that aren't shown. `n` is how many of them a source reports something else about. */
export const doubtedAmong = (n: number): string => (n ? ` (a source disagrees about ${formatNumber(n)})` : '');

export const hiddenText = (n: number, kind: string, doubted: number): string => `${formatNumber(n)} ${kind} connection${n === 1 ? '' : 's'} hidden${doubtedAmong(doubted)}`;
/** Beside a switch that is off: some that it would hide are in the chart all the same. */
export const keptText = (n: number): string => `${formatNumber(n)} ${n === 1 ? 'is' : 'are'} still shown, because a source disagrees`;
const HIDDEN_STATUS = [['enabled', 'It is enabled', 'enabled'], ['unknown', 'Its status is unknown', 'with an unknown status'], ['disabled', 'It is disabled', 'disabled']] as const;
/** For the sheet of a line: what the switches hide of it, and whether that is in use. A source disagrees about `doubted` of them. */
export function hiddenOnLine(connections: Pick<OrdinaryRow<'connection'>, 'status'>[], doubted: number): string {
  const n = connections.length;
  const found = HIDDEN_STATUS.map(([status, one, many]) => ({ one, many, count: connections.filter((c) => c.status === status).length })).filter(({ count }) => count);
  if (n === 1) return `1 more connection on this line is hidden${doubtedAmong(doubted)}. ${found[0]!.one}. The switches above the chart show it.`;
  return `${formatNumber(n)} more connections on this line are hidden${doubtedAmong(doubted)}: ${found.map(({ many, count }) => `${formatNumber(count)} ${many}`).join(', ')}. The switches above the chart show them.`;
}

/** The way of a line, for the d of an SVG path. */
export const pathOf = (points: Point[]) => points.map(({ x, y }, i) => `${i ? 'L' : 'M'}${x} ${y}`).join('');
/** A triangle whose tip is at `to`. */
export function arrow(from: Point, to: Point): string {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const [dx, dy] = [(to.x - from.x) / length, (to.y - from.y) / length];
  const [x, y] = [to.x - dx * 10, to.y - dy * 10];
  return pathOf([to, { x: x - dy * 5, y: y + dx * 5 }, { x: x + dy * 5, y: y - dx * 5 }]) + 'Z';
}
