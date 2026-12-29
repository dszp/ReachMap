import type { HistoryAnswer } from './api.ts';
import { ACCESS_ANSWERS, ACCESS_ENDS, ACCESS_LEVELS, ANSWERS, type Answer, FLOWS, IF_DOWN, SENSITIVITIES, STATUSES, SUBJECTS, TOP_CALLS } from './values.ts';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 2026-01-02 becomes "2 Jan 2026". Other text stays as it is: a field such as lastUsed can hold either. */
export function formatDate(text: string): string {
  const [, year, month, day] = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text) ?? [];
  const name = MONTHS[Number(month) - 1];
  return name ? `${Number(day)} ${name} ${year}` : text;
}
/** The parts of a moment where the reader is. The Worker has no reader's clock, so it names the time zone. */
function partsOf(iso: string, timeZone?: string): Record<string, string> {
  const format = new Intl.DateTimeFormat('en-US', { ...(timeZone !== undefined && { timeZone }), year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' });
  return Object.fromEntries(format.formatToParts(new Date(iso)).map(({ type, value }) => [type, value]));
}
const dayOf = ({ day, month, year }: Record<string, string>) => `${day} ${MONTHS[Number(month) - 1]} ${year}`;
/** The day of a moment, where the reader is. */
export const formatDay = (iso: string, timeZone?: string): string => dayOf(partsOf(iso, timeZone));
/** A moment in the reader's time, with its zone: "2 Jan 2026, 22:05 EST". */
export function formatMoment(iso: string, timeZone?: string): string {
  const parts = partsOf(iso, timeZone);
  return `${dayOf(parts)}, ${parts.hour}:${parts.minute} ${parts.timeZoneName}`;
}
/** The same moment for the name of a file: "2026-01-02-2205". */
export function momentForFile(iso: string, timeZone?: string): string {
  const { year, month, day, hour, minute } = partsOf(iso, timeZone);
  return `${year}-${month!.padStart(2, '0')}-${day!.padStart(2, '0')}-${hour}${minute}`;
}
export const formatNumber = (n: number): string => n.toLocaleString('en-US');
/** "1 vendor", "2 vendors" */
export const countOf = (n: number, noun: string): string => `${formatNumber(n)} ${noun}${n === 1 ? '' : 's'}`;

export const kindsOfData = (n: number): string => `${countOf(n, 'kind')} of data`;

const PLURALS = { connection: 'connections', system: 'systems', 'kind of data': 'kinds of data' };
export type Listed = keyof typeof PLURALS;
/** For above a list of current records. `archived` is how many archived ones it leaves out, or undefined if that isn't known: then "No connections" could be wrong. */
export const titleOfList = (n: number, noun: Listed, archived: number | undefined): string =>
  (n ? `${formatNumber(n)} ${n === 1 ? noun : PLURALS[noun]}` : `No ${archived === 0 ? '' : 'current '}${PLURALS[noun]}`);
/** The archived records that a list leaves out, or nothing if there are none. */
export const notListed = (archived: number | undefined, noun: Listed): string =>
  (archived === undefined ? `Any archived ${PLURALS[noun]} are not listed here.` : archived ? `${formatNumber(archived)} archived ${archived === 1 ? `${noun} is` : `${PLURALS[noun]} are`} not listed here.` : '');

export type AccessLevel = (typeof ACCESS_LEVELS)[number];
export const ACCESS_LABELS: Record<AccessLevel, string> = {
  admin: 'Full or admin', write: 'Can change data', unknown: 'Rights not confirmed', 'user-write': 'Changes as user',
  read: 'Can read data', 'user-read': 'Reads as user', 'sign-in': 'Sign-in only',
};
export const STATUS_LABELS: Record<(typeof STATUSES)[number], string> = { enabled: 'Enabled', disabled: 'Disabled', unknown: 'Unknown' };
const FLOW_LABELS: Record<(typeof FLOWS)[number], string> = {
  forward: 'One way, from "From" to "To"', reverse: 'One way, from "To" to "From"', both: 'Both ways', unknown: 'Unknown',
};
export const SENSITIVITY_LABELS: Record<(typeof SENSITIVITIES)[number], string> = {
  public: 'Public', internal: 'Internal', confidential: 'Confidential', restricted: 'Restricted',
};
/** For what nobody has shown yet. It never means no. */
export const NOT_CONFIRMED = 'Not confirmed';
const CONFIRMED_LABELS: Record<Answer, string> = { yes: 'Yes', no: 'No', unknown: NOT_CONFIRMED };
const CAN_ACCESS_LABELS: Record<(typeof ACCESS_ANSWERS)[number], string> = { change: 'Yes, it can change data', read: 'Yes, it can read data', no: 'No', unknown: NOT_CONFIRMED };
const ACCESS_BY_LABELS: Record<(typeof ACCESS_ENDS)[number], string> = { from: 'The “From” end', to: 'The “To” end', both: 'Both ends', unknown: NOT_CONFIRMED };
export const SUBJECT_LABELS: Record<(typeof SUBJECTS)[number], string> = { us: 'Ours', clients: 'Our clients’', both: 'Ours and our clients’', unknown: NOT_CONFIRMED };
export const DOWN_LABELS: Record<(typeof IF_DOWN)[number], string> = { stops: 'Work stops', slows: 'Some work stops or slows', nothing: 'Nothing stops', unknown: NOT_CONFIRMED };
export const CALL_LABELS: Record<(typeof TOP_CALLS)[number], string> = { points: 'Let the points decide', top: 'Always at the top', out: 'Keep out of the list' };
const ANSWER_LABELS: Record<Answer, string> = { yes: 'Yes', no: 'No', unknown: 'Unknown' };

export const ACTION_LABELS: Record<HistoryAnswer['changes'][number]['action'], string> = { create: 'Added', edit: 'Changed', archive: 'Archived', restore: 'Restored' };

/**
 * The words for every value that is a choice, by field. A vendor's status, the confidence and the last
 * use are free text in the model, but their usual words are choices too. Any other text stays as written.
 */
const CHOICES: Record<string, Record<string, string>> = {
  accessLevel: ACCESS_LABELS, flow: FLOW_LABELS, sensitivity: SENSITIVITY_LABELS,
  internal: ANSWER_LABELS, soldToClients: ANSWER_LABELS, clientsUse: ANSWER_LABELS, isConnected: CONFIRMED_LABELS, holdsData: CONFIRMED_LABELS, hasContract: CONFIRMED_LABELS, canAccess: CAN_ACCESS_LABELS, accessBy: ACCESS_BY_LABELS, about: SUBJECT_LABELS, ifDown: DOWN_LABELS, topCall: CALL_LABELS,
  usedBy: { us: 'We use it', clients: 'Clients use it', both: 'Both' }, // only history has it
  status: { ...STATUS_LABELS, paid: 'Paid', free: 'Free', trial: 'Trial', connected: 'Connected', disconnected: 'Disconnected', dormant: 'Dormant', canceled: 'Canceled' },
  confidence: { high: 'High', medium: 'Medium', low: 'Low', unknown: 'Unknown' },
  lastUsed: { 'no record': 'No record', 'none recorded': 'None recorded', unknown: 'Unknown' },
  priority: { 0: '0 (no priority)', 1: '1 (highest)', 2: '2', 3: '3 (lowest)' },
};

/** What a field with fixed choices can hold, in order. A status is that of a connection. */
export const choicesOf = (field: string): readonly string[] =>
  ({ accessLevel: ACCESS_LEVELS, flow: FLOWS, sensitivity: SENSITIVITIES, status: STATUSES, internal: ANSWERS, soldToClients: ANSWERS, clientsUse: ANSWERS, isConnected: ANSWERS, holdsData: ANSWERS, hasContract: ANSWERS, canAccess: ACCESS_ANSWERS, accessBy: ACCESS_ENDS, about: SUBJECTS, ifDown: IF_DOWN, topCall: TOP_CALLS, priority: ['0', '1', '2', '3'] } as Record<string, readonly string[]>)[field] ?? [];

/** True for a value with words of its own, false for free text. */
export const isChoice = (field: string, value: string): boolean => Object.hasOwn(CHOICES[field] ?? {}, value);

/** The fields that hold a date. In any other field, text like a date is a name or an ID that only looks like one. */
const DATES = ['lastReviewed', 'renewalDate', 'diligenceReviewDate', 'lastRotated', 'lastUsed'];

/** Which way data moves, in words too, because an arrow alone is easy to misread. */
export function movesText(flow: (typeof FLOWS)[number], from: string, to: string): string {
  if (flow === 'forward') return `${from} → ${to}`;
  if (flow === 'reverse') return `${to} → ${from}`;
  return flow === 'both' ? `${from} ↔ ${to}, both ways` : `${from} and ${to}, direction unknown`;
}

export const NOT_RECORDED = 'Not recorded';
export const EMPTY_TEXT = 'Recorded as empty';
export const EMPTY_LIST = 'None';

export type FieldValue = string | number | readonly string[] | null;

/** One value as text. Nothing recorded, empty text, an empty list and zero each read differently. */
export function describe(field: string, value: FieldValue): string {
  if (value === null) return NOT_RECORDED;
  if (typeof value === 'object') return value.length ? value.join(', ') : field === 'statusPages' ? NOT_RECORDED : EMPTY_LIST;
  const text = String(value);
  if (!text.trim()) return EMPTY_TEXT;
  if (isChoice(field, text)) return CHOICES[field]![text]!;
  return DATES.includes(field) ? formatDate(text) : text;
}
