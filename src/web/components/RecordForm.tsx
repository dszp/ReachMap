import { useForm, useStore } from '@tanstack/react-form';
import { useEffect, useRef, useState } from 'react';
import { BAD_DATE, type Entity, type FieldError, HIDDEN } from '../../shared/model.ts';
import { type Current, type Outcome, useSend } from '../lib/change.ts';
import { type Draft, type Drafts, type StoredRecord, type Values, check, describeDraft, isSame, toDraft, toDrafts, toNew, toPatch, withoutBlanks } from '../lib/draft.ts';
import { useOpenForm } from '../lib/editing.tsx';
import { type Control, addTitle, controlsOf } from '../../shared/fields.ts';
import { type Records, orgsOf, useRecords } from '../lib/records.ts';
import { ConflictNotice } from './ConflictNotice.tsx';
import { ControlField } from './control-field.tsx';
import { FormFrame, Notice, OutcomeNotice, ReasonField, errorOf, focusFirstProblem } from './forms.tsx';

/** What a new record starts with, as the database would fill it in. */
const STARTS: { [E in Entity]?: Values } = {
  connection: { priority: 0, accessBy: 'unknown' }, vendor: { internal: 'unknown', soldToClients: 'unknown', clientsUse: 'unknown', isConnected: 'unknown', holdsData: 'unknown', canAccess: 'unknown', ifDown: 'unknown', topCall: 'points' },
  system: { isConnected: 'unknown', holdsData: 'unknown', canAccess: 'unknown' }, vendor_use: { hasContract: 'unknown' }, data_item: { about: 'unknown' },
};
/** A name that no field has. */
const REASON = 'reason';

type Choice = {
  /** What the person typed, also while the stored value is chosen. */
  mine: Draft; choice: 'mine' | 'stored' | undefined; by: { actor: string; at: string } | undefined;
};
type Conflict = { version: number; choices: Record<string, Choice>; archivedBy: string | undefined };

/**
 * Adds a record, or edits `record`. Someone who saves gets the record that they saw, with only their
 * own changes: only changed fields are sent, with the version that they come from.
 */
export function RecordForm({ entity, record, name, parent = {}, onSaved }: {
  entity: Entity;
  /** null adds one. The form keeps the record that it started with, whatever is loaded later. */
  record: StoredRecord | null;
  /** What to call the record. */
  name?: string;
  /** What is already known of a new record, such as the vendor of the page. The form asks for the rest. */
  parent?: Values;
  /** What to do after the form has closed. It isn't called if the person left the form first. */
  onSaved?: ((id: string) => void) | undefined;
}) {
  const isNew = record === null;
  const { data: records } = useRecords(() => isNew && 'orgId' in allFields(entity));
  const orgs = isNew && records ? orgsFor(entity, parent, records) : [];
  const [all] = useState(() => controlsOf(entity, isNew));
  // With one organization, there is nothing to choose.
  const onlyOrg = orgs.length === 1 && all.some(({ key }) => key === 'orgId') ? orgs[0] : undefined;
  const controls = onlyOrg ? all.filter(({ key }) => key !== 'orgId') : all;
  /** What a new record has that the form doesn't ask for. */
  const fixed = { ...parent, ...(onlyOrg && { orgId: onlyOrg }) };

  const [stored, setStored] = useState<StoredRecord | null>(record);
  const [start] = useState<Drafts>(() => ({ ...toDrafts(all, record ?? { ...STARTS[entity], ...parent }, isNew), [REASON]: '' }));
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [outcome, setOutcome] = useState<Outcome>();
  const [conflict, setConflict] = useState<Conflict>();
  const { isSending, send, again } = useSend();
  const frame = useRef<HTMLDivElement>(null);
  /** Counts the times that something was refused, so that the focus moves each time. */
  const [refusals, setRefusals] = useState(0);
  useEffect(() => { if (refusals) focusFirstProblem(frame.current); }, [refusals]);

  const form = useForm({ defaultValues: start, onSubmit: ({ value }) => submit(value) });
  const drafts = useStore(form.store, (state) => state.values);
  const isUnsaved = !isSame(withMarks(drafts), withMarks(start));
  const isUnsure = outcome?.kind === 'unsure';
  const { close } = useOpenForm({ isUnsaved, isSent: isSending || isUnsure });

  const refuse = (found: FieldError[]) => { setErrors(found); setRefusals((n) => n + 1); };

  async function submit(typed: Drafts) {
    // On screen too: a message counts the entries of a list as they are checked.
    const values = withoutBlanks(typed);
    for (const [key, draft] of Object.entries(values)) if (!isSame(draft, typed[key])) form.setFieldValue(key, draft);
    setOutcome(undefined);
    const reason = String(values[REASON] ?? '');
    const open = Object.entries(conflict?.choices ?? {}).filter(([, { choice }]) => !choice);
    if (open.length) return refuse(open.map(([key]) => ({ field: choiceOf(key), message: 'Choose one of the two.' })));
    const patch = stored ? toPatch(controls, values, stored) : toNew(controls, values, fixed);
    // Then every choice was for what is stored.
    if (conflict && !Object.keys(patch).length) return void close('Nothing was saved. The record stays as it was stored.');
    const checked = check(entity, patch, reason, stored);
    const inputs = inputErrors(frame.current, controls, values, stored);
    // Next to those, "Change at least one field" would only confuse.
    const found = [...inputs, ...checked.errors.filter(({ field }) => field || !inputs.length)];
    if (found.length) return refuse(found);
    setErrors([]);
    return settle(await send({ entity, base: stored, patch: checked.patch, reason: reason.trim() }));
  }

  function settle(result: Outcome | undefined) {
    if (!result) return;
    setOutcome(undefined);
    if (result.kind === 'saved') {
      if (close('Saved.')) onSaved?.(result.id);
    } else if (result.kind === 'invalid') refuse(result.errors);
    else if (result.kind === 'conflict') startConflict(result.current);
    else setOutcome(result);
  }

  function startConflict({ record: now, changes }: Current) {
    const newer = changes.filter(({ version }) => version > stored!.version);
    // The values of a credential aren't loaded, but the history tells which of them exist.
    const known = entity === 'credential' ? Object.fromEntries(newer.toReversed().flatMap(({ fields }) => fields.map((field) => [field.field, field.new]))) : {};
    const next: StoredRecord = entity === 'credential' ? { ...stored, ...known, version: now.version } : now;
    const choices: Conflict['choices'] = {};
    const typed = withoutBlanks(drafts);
    for (const control of controls) {
      const draft = typed[control.key];
      const current = toDraft(control, next, false);
      // What nobody touched here takes the current value. What is the same on both sides needs no choice.
      if (isSame(draft, toDraft(control, stored!, false)) || (!control.isSensitive && isSame(draft, current))) form.setFieldValue(control.key, current);
      else {
        const by = newer.find(({ fields }) => fields.some(({ field }) => control.fields.includes(field)));
        choices[control.key] = { mine: draft, choice: by ? undefined : 'mine', by };
      }
    }
    setStored(next);
    setErrors([]);
    const last = newer.find(({ action }) => action === 'archive' || action === 'restore');
    setConflict({ version: next.version, choices, archivedBy: last?.action === 'archive' ? last.actor : undefined });
  }

  /** What someone types counts as their choice. */
  function change(key: string, draft: Draft) {
    const mine = withoutBlanks({ draft }).draft;
    form.setFieldValue(key, draft);
    setErrors((before) => before.filter(({ field }) => field !== choiceOf(key) && !controls.find((control) => control.key === key)?.fields.includes(field)));
    if (conflict?.choices[key]) setConflict({ ...conflict, choices: { ...conflict.choices, [key]: { ...conflict.choices[key], mine, choice: 'mine' } } });
  }
  function choose(control: Control, choice: 'mine' | 'stored') {
    const before = conflict!.choices[control.key]!;
    setErrors((all) => all.filter(({ field }) => field !== choiceOf(control.key)));
    setConflict({ ...conflict!, choices: { ...conflict!.choices, [control.key]: { ...before, choice } } });
    form.setFieldValue(control.key, choice === 'mine' ? before.mine : toDraft(control, stored!, false));
  }

  const placed = new Set([REASON, ...controls.flatMap(({ key, fields }) => [...fields, choiceOf(key)])]);
  const others = errors.filter(({ field }) => !placed.has(field));
  return (
    <div ref={frame}>
      <FormFrame
        title={isNew ? addTitle(entity) : `Edit ${name}`} isSending={isSending} isLocked={isUnsure} submit="Save"
        notice={<OutcomeNotice outcome={outcome} onAgain={() => void again().then(settle)} />} onSubmit={() => void form.handleSubmit()}
      >
        {others.length > 0 && <Notice key={refusals}>{others.map(({ field, message }) => <p key={`${field} ${message}`}>{message}</p>)}</Notice>}
        {conflict && (
          <ConflictNotice
            key={conflict.version} archivedBy={conflict.archivedBy} onChoose={(key, choice) => choose(controls.find((control) => control.key === key)!, choice)}
            fields={controls.flatMap((control) => {
              const at = conflict.choices[control.key];
              return at ? [{
                key: control.key, label: control.label, choice: at.choice, by: at.by, error: errorOf(errors, choiceOf(control.key)),
                mine: inWords(control, at.mine, records), stored: storedInWords(control, stored!, records),
              }] : [];
            })}
          />
        )}
        {onlyOrg && <p className="text-sm text-muted-foreground">{`For the organization ${onlyOrg}.`}</p>}
        {controls.map((control) => (
          <form.Field key={control.key} name={control.key}>
            {(field) => (
              <ControlField
                control={control} draft={field.state.value} error={errorOf(errors, ...control.fields)} wrongEntry={errors.find(({ field: name }) => control.fields.includes(name))?.entry} onChange={(draft) => change(control.key, draft)}
                stored={stored?.[control.key]} isNew={isNew} records={records} orgs={orgs}
              />
            )}
          </form.Field>
        ))}
        <form.Field name={REASON}>
          {(field) => <ReasonField value={String(field.state.value ?? '')} error={errorOf(errors, REASON)} onType={(text) => { setErrors((before) => before.filter((error) => error.field !== REASON)); field.handleChange(text); }} />}
        </form.Field>
      </FormFrame>
    </div>
  );
}

const allFields = (entity: Entity) => Object.fromEntries(controlsOf(entity, true).map(({ key }) => [key, true]));
/** An organization has one contract with a vendor, and an archived one counts. */
function orgsFor(entity: Entity, parent: Values, records: Records): string[] {
  const taken = entity === 'vendor_use' ? (records.usesOfVendor.get(String(parent.vendorId)) ?? []).map((use) => use.orgId) : [];
  return orgsOf(records).filter((org) => !taken.includes(org));
}
/** Where the error of a conflict's choice goes. No field has a name like this. */
const choiceOf = (key: string) => `choice of ${key}`;
/** JSON leaves out undefined, which means that a sensitive value is kept. */
const withMarks = (drafts: Drafts) => Object.entries(drafts).map(([key, draft]) => [key, draft === undefined ? { kept: true } : draft]);
/** A list keeps its entries apart, because an entry can have a comma. */
const inWords = (control: Control, draft: Draft, records: Records | undefined) => (Array.isArray(draft) && draft.length ? draft : describeDraft(control, draft, records));
/** A sensitive value reads "(hidden)", because the form doesn't have it. */
const storedInWords = (control: Control, stored: StoredRecord, records: Records | undefined) =>
  inWords(control, control.isSensitive ? (stored[control.key] === null ? null : HIDDEN) : toDraft(control, stored, false), records);

/** What only the controls know: a date that is half typed looks empty, and so does a value that was to be replaced. */
function inputErrors(frame: HTMLElement | null, controls: Control[], drafts: Drafts, stored: StoredRecord | null): FieldError[] {
  const halfDates = [...(frame?.querySelectorAll<HTMLInputElement>('input[type=date]') ?? [])].filter((input) => input.validity.badInput).map((input) => ({ field: input.name, message: BAD_DATE }));
  const empty = controls.filter(({ key, isSensitive }) => isSensitive && stored && stored[key] !== null && drafts[key] === '').map(({ key }) => ({ field: key, message: 'Enter the new value, or keep the stored one.' }));
  return [...halfDates, ...empty];
}
