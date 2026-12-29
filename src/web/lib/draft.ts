import type { Row } from '../../shared/model.ts';
import { type Entity, type FieldError, HIDDEN, NO_REASON, REASON, isOrdinary, parseAdded, parsePatch, recordErrors } from '../../shared/model.ts';
import { type FieldValue, describe } from '../../shared/format.ts';
import type { Control } from '../../shared/fields.ts';
import { type Records, endOf } from './records.ts';

// What a form holds while someone edits, and how that becomes a change. The rules are the server's own.

export type Values = Record<string, unknown>;
/**
 * What a form edits. The sensitive fields of a credential have only HIDDEN, if something is stored,
 * or null. Those of a connection are missing, because only /api/sensitive gives them.
 */
export type StoredRecord = Values & { id?: string | undefined; version: number };
/** Leaves out the sensitive values, and keeps whether there are any. */
export const withoutSensitive = (entity: Entity, row: Row<'credential'>): StoredRecord =>
  Object.fromEntries(Object.entries(row).map(([field, value]) => [field, value === null || isOrdinary(entity, field) ? value : HIDDEN])) as StoredRecord;

/** null: not recorded. undefined: a sensitive value that stays as it is. An end is "vendor:<ID>" or "system:<ID>". */
export type Draft = string | string[] | null | undefined;
export type Drafts = Record<string, Draft>;

export const isBlank = (draft: Draft) => draft === null || (typeof draft === 'string' && !draft.trim());

/** What a control starts with. For a new record, `values` has what is already known. */
export function toDraft({ key, fields, input, isSensitive }: Control, values: Values, isNew: boolean): Draft {
  // null means that nothing is stored, so there is nothing to keep.
  if (isSensitive && !isNew && values[key] !== null) return undefined;
  if (input === 'end') {
    const [vendorId, systemId] = fields.map((field) => values[field]);
    return vendorId ? `vendor:${vendorId}` : systemId ? `system:${systemId}` : null;
  }
  const value = values[key] ?? null;
  if (input === 'list') return [...((value as string[] | null) ?? [])];
  return value === null ? null : String(value);
}
export const toDrafts = (controls: Control[], values: Values, isNew: boolean): Drafts =>
  Object.fromEntries(controls.map((control) => [control.key, toDraft(control, values, isNew)]));

/** The same without the entries of a list that nobody filled in. */
export const withoutBlanks = (drafts: Drafts): Drafts =>
  Object.fromEntries(Object.entries(drafts).map(([key, draft]) => [key, Array.isArray(draft) ? draft.filter((entry) => entry.trim()) : draft]));

/** The fields that a control sets, as a change has them. Text isn't trimmed here: the shared rules do that. */
function toValues({ key, fields, input }: Control, draft: Draft): Values {
  if (input === 'end') {
    const [kind, id] = typeof draft === 'string' ? [draft.slice(0, draft.indexOf(':')), draft.slice(draft.indexOf(':') + 1)] : [];
    return { [fields[0]!]: kind === 'vendor' ? id : null, [fields[1]!]: kind === 'system' ? id : null };
  }
  if (Array.isArray(draft)) return { [key]: withoutBlanks({ draft }).draft };
  if (isBlank(draft)) return { [key]: null };
  return { [key]: key === 'priority' ? Number(draft) : draft };
}

export const isSame = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The fields that differ from the stored record. Sending an unchanged sensitive field would record a view of it. */
export function toPatch(controls: Control[], drafts: Drafts, stored: Values): Values {
  const patch: Values = {};
  for (const control of controls) {
    const draft = drafts[control.key];
    if (isSame(draft, toDraft(control, stored, false))) continue;
    for (const [field, value] of Object.entries(toValues(control, draft))) {
      // Of a sensitive value, only null is known.
      if (!isSame(value, stored[field]) && !(value === null && stored[field] === undefined && !control.isSensitive)) patch[field] = value;
    }
  }
  return patch;
}

/** The fields of a new record. What nobody filled in is left out. `fixed` has what the form doesn't ask for. */
export function toNew(controls: Control[], drafts: Drafts, fixed: Values): Values {
  const values = Object.assign({}, fixed, ...controls.map((control) => toValues(control, drafts[control.key]))) as Values;
  return Object.fromEntries(Object.entries(values).filter(([field, value]) => value !== null && !(field !== 'dataTypes' && isSame(value, []))));
}

/** What is wrong with a change, and the change as the server will store it. */
export function check(entity: Entity, patch: Values, reason: string, stored: Values | null): { errors: FieldError[]; patch: Values } {
  const parsed = stored ? parsePatch(entity, patch) : parseAdded(entity, patch);
  const errors = parsed.ok ? (stored ? recordErrors(entity, { ...stored, ...parsed.value }) : []) : parsed.errors;
  return { errors: [...errors, ...reasonErrors(reason)], patch: parsed.ok ? parsed.value : patch };
}
export function reasonErrors(reason: string): FieldError[] {
  const parsed = REASON.safeParse(reason);
  const message = parsed.success ? (parsed.data ? undefined : NO_REASON) : parsed.error.issues[0]!.message;
  return message ? [{ field: 'reason', message }] : [];
}

/** What a control holds, in words. */
export function describeDraft({ key, input }: Control, draft: Draft, records: Records | undefined): string {
  if ((input === 'end' || input === 'vendor') && typeof draft === 'string' && draft) {
    const [entity, id] = input === 'vendor' ? ['vendor', draft] : [draft.slice(0, draft.indexOf(':')), draft.slice(draft.indexOf(':') + 1)];
    return endOf(records, entity as 'vendor' | 'system', id!).name ?? id!;
  }
  return describe(key, (draft ?? null) as FieldValue);
}

/** Today where the person is, as YYYY-MM-DD. */
export function today(): string {
  const now = new Date(Date.now());
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
}
