import type { AccessLevel } from './format.ts';
import { ACCESS_LABELS } from './format.ts';
import type { Category } from './clients.ts';
import type { ACCESS, CONNECTED, HOLDS } from './reach.ts';

// The name and the meaning of everything that a chart can draw. The chart, its legend, the details of a box or a line and
// the printed chart all read it. A new level, state or edge doesn't compile until it is here, and a test draws every
// combination and fails if something in it has no entry.

export type Meaning = { name: string; meaning: string };
/** On paper there is less room, and no color. */
type OnPaper = Meaning & { paper: string };

const levels: Record<AccessLevel, string> = {
  admin: 'It can do almost anything in the system that it reaches, such as change data, settings or users.',
  write: 'It can add, change or delete data in the system that it reaches. Assume that it can read it too.',
  unknown: 'Nobody has confirmed what it can do. Until someone checks, assume that it can change data.',
  'user-write': 'It can change what the person who signed in can change, and nothing else.',
  read: 'It can read data in the system that it reaches, but not change it.',
  'user-read': 'It can read what the person who signed in can read, but not change it.',
  'sign-in': 'People sign in with their account. Only identity moves, such as their name and email address.',
};
export const LEVELS = Object.fromEntries(Object.entries(levels).map(([level, meaning]) => [level, { name: ACCESS_LABELS[level as AccessLevel], meaning }])) as Record<AccessLevel, Meaning>;

export const FLOW_SIGNS: Record<'one' | 'both' | 'unknown', OnPaper> = {
  one: { name: 'Arrow at one end', meaning: 'Data moves the way that the arrow points.', paper: 'Data moves the way the arrow points' },
  both: { name: 'Arrows at both ends', meaning: 'Data moves both ways.', paper: 'Data moves both ways' },
  unknown: { name: 'No arrow', meaning: 'Nobody has confirmed which way data moves.', paper: 'No arrow: the direction is not confirmed' },
};
export const LINE_SIGNS: Record<'on' | 'off' | 'neutral' | 'shared', Meaning & { paper: string | null }> = {
  on: { name: 'Colored line', meaning: 'At least one connection works, or may work. The color is that of its access level.', paper: null },
  off: { name: 'Dashed line', meaning: 'Every connection is disabled, so no data should move.', paper: 'Dashed: every connection is disabled' },
  neutral: { name: 'Gray line', meaning: 'The connections shown are disabled, but a hidden one works, or may work. Use the switches above the chart to show it.', paper: 'Gray: only disabled connections are shown, but others are left out' },
  shared: { name: 'Thin gray line', meaning: 'Several lines run together here. It says nothing about access.', paper: 'Thin: the way that several lines share' },
};
export const EDGE_SIGNS: Record<'center' | 'strong' | 'normal' | 'quiet', Meaning & { paper: string | null }> = {
  center: { name: 'Thick edge', meaning: 'What this chart is about. Every line starts here.', paper: 'The center of this chart' },
  strong: { name: 'Double edge', meaning: 'A vendor that we use or sell to clients. These come first.', paper: 'Double edge: a vendor that we use or sell to clients' },
  normal: { name: 'Thin edge, bold name', meaning: 'A system, or a vendor whose relationship to us is not known yet.', paper: null },
  quiet: { name: 'Thin edge, gray name', meaning: 'A vendor marked as not in use or clients only. These come last.', paper: 'Gray edge: a vendor marked as not in use or clients only' },
};
export const CONNECTED_FACTS: Record<(typeof CONNECTED)[number], Meaning> = {
  yes: { name: 'Connected', meaning: 'At least one connection works, or may work, and does more than sign people in.' },
  'sign-in': { name: 'Connected, sign-in only', meaning: 'People sign in through the connection. No business data moves beyond identity.' },
  no: { name: 'Not connected', meaning: 'Someone recorded that no link exists, with what shows it.' },
  off: { name: 'Connections disabled', meaning: 'Every connection that is recorded is disabled.' },
  unknown: { name: 'Connected: not confirmed', meaning: 'No connection is recorded. That does not mean that there is none.' },
};
export const HOLDS_FACTS: Record<(typeof HOLDS)[number], Meaning> = {
  yes: { name: 'Holds data', meaning: 'It keeps its own copy. Select the box to see which data, whose it is and how sensitive it is.' },
  no: { name: 'Keeps no copy of data', meaning: 'Someone recorded that it keeps no copy, with what shows it.' },
  unknown: { name: 'Holds data: not confirmed', meaning: 'Nobody has confirmed whether it keeps a copy. That does not mean no.' },
};
export const ACCESS_FACTS: Record<(typeof ACCESS)[number], Meaning> = {
  change: { name: 'Can change data elsewhere', meaning: 'Its permissions let it change data in another system, even if it keeps no copy. Assume that it can read it too.' },
  read: { name: 'Can read data elsewhere', meaning: 'Its permissions let it read data in another system, but not change it.' },
  'read-more': { name: 'Can read data, maybe more', meaning: 'It can read data in another system. What another of its connections allows is not confirmed.' },
  none: { name: 'Can access: identity only', meaning: 'It gets the identity of people who sign in, and its permissions give it nothing else.' },
  no: { name: 'No access to data elsewhere', meaning: 'Someone recorded that it can’t read or change data anywhere else, with what shows it.' },
  off: { name: 'Access turned off', meaning: 'Every connection that gave it access is disabled.' },
  unknown: { name: 'Can access: not confirmed', meaning: 'Nobody has confirmed what it can read or change elsewhere. That does not mean nothing.' },
};
export const MARKS: Record<'doubted' | 'hidden' | 'partly' | 'archived' | 'possible', Meaning> = {
  doubted: { name: 'Star before the access level', meaning: 'A source reports something else than what is recorded. Select the label to see what.' },
  hidden: { name: '“Hidden” on a label', meaning: 'The switches above the chart leave these connections out.' },
  partly: { name: '“Some directions unknown”', meaning: 'The arrows show only the directions that are known.' },
  archived: { name: '“Archived” in a box', meaning: 'The record is archived, but something in the chart still refers to it.' },
  possible: { name: 'Stripes, “Possible, not proven”', meaning: 'On Breach lookup: a place that someone could go to next. Permissions allow it, but nothing shows that it happened.' },
};

/** On Top vendors: what a point, a row and a line beside the list look like. */
export const POINT_SIGNS: Record<'full' | 'could' | 'none' | 'open', Meaning> = {
  full: { name: 'Filled dot', meaning: 'One point, from a confirmed fact.' },
  could: { name: 'Dashed dot with a question mark', meaning: 'One point that it could get. The fact is not confirmed, so it does not count.' },
  none: { name: 'Empty dot', meaning: 'A point that it does not get.' },
  open: { name: 'Question mark before text', meaning: 'Nobody has confirmed this. “Could be” gives the total in the worst case.' },
};
export const ROW_SIGNS: Record<'chosen' | 'related' | 'top' | 'out', Meaning> = {
  chosen: { name: 'Thick edge around a row', meaning: 'The vendor that you selected.' },
  related: { name: 'Medium edge around a row', meaning: 'It is connected to the selected vendor. The gray strip says who can do what.' },
  top: { name: 'Double edge, tag with a pin', meaning: 'Someone put it at the top. Its points stay the same.' },
  out: { name: 'Double edge, pin crossed out', meaning: 'Someone keeps it out of the list. Its points stay the same.' },
};
export const SIDE_SIGNS: Record<'line' | 'chosen', Meaning> = {
  line: { name: 'Thin line beside the list', meaning: 'Joins two vendors in the list that are directly connected.' },
  chosen: { name: 'Thick line beside the list', meaning: 'A connection of the selected vendor. Its color is the highest access level, and an arrow is where data moves to.' },
};

/** On Clients’ data: what each row counts. The icon and the bar belong to the row, and a no never looks like something that isn't confirmed. */
export const CLIENTS_SIGNS: Record<Category, Meaning> = {
  'copy-change': { name: 'Keeps a copy, and can change it elsewhere', meaning: 'It keeps clients’ data, and can change clients’ data in another place too.' },
  copy: { name: 'Keeps a copy', meaning: 'It keeps clients’ data. It may read some elsewhere, or that is not confirmed.' },
  change: { name: 'Can change it elsewhere', meaning: 'It can change data in a place that has clients’ data. No copy of its own is confirmed: each vendor says why.' },
  read: { name: 'Can read it elsewhere', meaning: 'It can read data in a place that has clients’ data, but not change it. No copy of its own is confirmed.' },
  open: { name: 'Not confirmed', meaning: 'Nobody has confirmed whether it keeps or can reach clients’ data. That does not mean no.' },
  other: { name: 'Keeps only our own data', meaning: 'All that it keeps is recorded as ours, and it has no access to clients’ data elsewhere. With a filter, it keeps only other data than you chose.' },
  none: { name: 'Recorded as no', meaning: 'Someone recorded that it keeps no copy, and it has no access to clients’ data elsewhere.' },
};

/** What a permission says, and what it doesn't. */
export const NOT_PROOF = 'A permission does not prove use, and access does not prove that a copy is kept.';

const TABLES = { level: LEVELS, flow: FLOW_SIGNS, line: LINE_SIGNS, edge: EDGE_SIGNS, connected: CONNECTED_FACTS, holds: HOLDS_FACTS, access: ACCESS_FACTS, mark: MARKS, point: POINT_SIGNS, row: ROW_SIGNS, side: SIDE_SIGNS, clients: CLIENTS_SIGNS };
export type SignKind = keyof typeof TABLES;
type Part = { title: string; about: string; kinds: readonly SignKind[] };
/** The parts of the legend of a chart, in order. `kind/key` names each sign, in the data-sign of what draws it. */
export const LEGEND: readonly Part[] = [
  { title: 'Access level', about: `The icon and words at the top of a label say the most that its connections allow. ${NOT_PROOF}`, kinds: ['level'] },
  { title: 'Lines and arrows', about: 'A line joins two boxes that are connected. Its label says how many connections it stands for.', kinds: ['flow', 'line'] },
  { title: 'In each box: connected to', about: 'A link exists, whatever it is for.', kinds: ['connected'] },
  { title: 'In each box: holds data', about: 'Whether it keeps its own copy.', kinds: ['holds'] },
  { title: 'In each box: can access data', about: 'What its permissions allow in other systems. A vendor counts with its systems.', kinds: ['access'] },
  { title: 'Edges of boxes', about: 'The line under the name says “System”, or what the vendor is to us.', kinds: ['edge'] },
  { title: 'Other marks', about: 'These appear only where they apply.', kinds: ['mark'] },
];
/** The same for Top vendors, with only what that page draws. */
export const TOP_LEGEND: readonly Part[] = [
  { title: 'Points', about: 'Each of the four facts gives up to 3 points.', kinds: ['point'] },
  { title: 'Rows and lines', about: 'Select a vendor to see its connections.', kinds: ['row', 'side'] },
  { title: 'Access level', about: NOT_PROOF, kinds: ['level'] },
  { title: 'Data moves', about: 'The arrow beside a connected vendor. Its right end is that vendor.', kinds: ['flow'] },
  { title: 'Holds data', about: 'Whether it keeps its own copy.', kinds: ['holds'] },
];
/** The same for Clients’ data. */
export const CLIENTS_LEGEND: readonly Part[] = [
  { title: 'Rows', about: 'Solid bars are confirmed, striped bars are not, and empty bars are recorded as not having it. A longer bar means more vendors.', kinds: ['clients'] },
];
export const signsOf = (kind: SignKind): { sign: string; key: string; name: string; meaning: string }[] =>
  Object.entries(TABLES[kind] as Record<string, Meaning>).map(([key, { name, meaning }]) => ({ sign: `${kind}/${key}`, key, name, meaning }));
/** Every sign that has an entry. */
export const SIGNS: ReadonlySet<string> = new Set([...LEGEND, ...TOP_LEGEND, ...CLIENTS_LEGEND].flatMap(({ kinds }) => kinds.flatMap((kind) => signsOf(kind).map(({ sign }) => sign))));
