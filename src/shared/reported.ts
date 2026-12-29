import type { CountEntry, RecordedValue, SourceReport } from './api.ts';
import { labelOf } from './fields.ts';
import { type FieldValue, describe, formatDay, isChoice, movesText } from './format.ts';
import type { NeverHidden } from './graph.ts';
import { hasSameLinks } from './links.ts';
import { type OrdinaryRow, WEB_LINKS } from './model.ts';
import { ACCESS_LEVELS, FACTS } from './values.ts';

// What sources report, beside what is recorded.

/** History and observations keep every single value as text. */
export const isSameValue = (field: string, value: FieldValue, reported: RecordedValue): boolean => (WEB_LINKS.includes(field) ? hasSameLinks(value, reported)
  : Array.isArray(value) ? JSON.stringify(value) === JSON.stringify(reported) : (value === null ? null : String(value)) === reported);

/** The reports that differ from what is recorded. One about a record that `recordOf` doesn't give is left out. */
export const differingFrom = <T extends { field: string; value: RecordedValue }>(reports: readonly T[], recordOf: (report: T) => object | undefined): T[] =>
  reports.filter((report) => {
    const record = recordOf(report) as Record<string, FieldValue | undefined> | undefined;
    return record !== undefined && !isSameValue(report.field, record[report.field] ?? null, report.value);
  });

/** What says between which ends data moves, and which way. */
export const MOVES = ['flow', 'fromVendorId', 'fromSystemId', 'toVendorId', 'toSystemId'] as const;
/** The fields that lists, cards and charts show of a record. A report about any other field is on the record's own page only. No field about a password manager may be here. */
export const LISTED = {
  connection: ['name', 'vendorId', ...MOVES, 'dataTypes', 'accessLevel', 'status', 'turnOff'],
  vendor: ['internal', 'soldToClients', 'clientsUse', 'isConnected', 'holdsData', 'canAccess', 'ifDown', 'website', 'statusPages', 'securityPage', 'securityContact', 'supportContact', 'noStatusPage', 'noSecurityContact'],
  vendor_use: ['status'],
} as const satisfies { [E in SourceReport['entity']]: readonly (keyof OrdinaryRow<E>)[] };

type AccessLevel = (typeof ACCESS_LEVELS)[number];
/** The IDs of the connections that a source reports another status for. `reports` are those that differ. */
export const doubtedStatus = (reports: readonly { entity: string; entityId: string; field: string }[]): Set<string> =>
  new Set(reports.filter(({ entity, field }) => entity === 'connection' && field === 'status').map(({ entityId }) => entityId));
/**
 * The connections that a chart shows although they are recorded as sign-in only, or as disabled: a source reports
 * more access, or another status. In an incident, what may work must not be out of sight. `reports` are those about
 * connections that differ. No level is lower than sign-in only, so any other one is higher.
 */
export function neverHidden(reports: readonly { entityId: string; field: string; value: RecordedValue }[]): NeverHidden {
  const about = (field: string, recorded: string) => new Set(reports.filter((report) => report.field === field && report.value !== recorded).map(({ entityId }) => entityId));
  return { signInOnly: about('accessLevel', 'sign-in'), disabled: about('status', 'disabled') };
}
/** The access levels that sources report, highest first, each once. */
export const levelsIn = (reports: readonly Pick<SourceReport, 'field' | 'value'>[]): AccessLevel[] =>
  ACCESS_LEVELS.filter((level) => reports.some(({ field, value }) => field === 'accessLevel' && value === level));

export const reportText = (field: string, source: string, value: RecordedValue): string => `${source} reported: ${describe(field, value)}`;

const aboutOf = (entity: SourceReport['entity'], field: string, source: string) => `${source} reported for ${labelOf(entity, field)}: `;
/** What sources report about what a vendor is to us. It stands apart from the recorded answer, so it says which one it is about. */
export const factReports = (reports: readonly SourceReport[]): { source: string; observedAt: string; text: string }[] => FACTS.flatMap(([fact]) => reports
  .filter(({ field }) => field === fact).map(({ field, source, value, observedAt }) => ({ source, observedAt, text: `${aboutOf('vendor', field, source)}${describe(field, value)}` })));

type Flow = OrdinaryRow<'connection'>['flow'];
/**
 * The words for what a source reports about a connection, with the day. `text` can stand beside the recorded value,
 * and `named` also says which field it is about. `nameOf` gives the name of a vendor or system by its ID.
 */
export function connectionReport(
  { field, source, value, observedAt }: Omit<SourceReport, 'entity' | 'entityId'>, ends: { from: string; to: string }, nameOf: (kind: 'vendor' | 'system', id: string | null) => string,
): { text: string; named: string } {
  const on = `, on ${formatDay(observedAt)}`;
  const about = aboutOf('connection', field, source);
  if (field === 'flow' && isChoice(field, String(value))) {
    const text = `${source} reported: ${movesText(value as Flow, ends.from, ends.to)}${on}`;
    return { text, named: text };
  }
  const [, end, kind] = /^(from|to)?(vendor|system)Id$/i.exec(field) ?? [];
  if (!kind) return { text: `${reportText(field, source, value)}${on}`, named: `${about}${describe(field, value)}${on}` };
  const name = `${nameOf(kind.toLowerCase() as 'vendor' | 'system', value as string | null)}${on}`;
  return { text: `${end ? about : `${source} reported: `}${name}`, named: `${about}${name}` };
}

/** The latest count by a person, whatever they called it, and the latest of each source. `counts` is newest first. */
export function latestOf(counts: CountEntry[]): CountEntry[] {
  const byPerson = counts.find((count) => count.kind === 'person');
  return [...(byPerson ? [byPerson] : []), ...counts.filter((count) => count.kind !== 'person')];
}
export const doCountsDiffer = (latest: CountEntry[]): boolean => new Set(latest.map(({ count }) => count)).size > 1;
