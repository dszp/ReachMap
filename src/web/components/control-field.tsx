import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef } from 'react';
import { WEB_LINKS, defaultOf } from '../../shared/values.ts';
import { type Draft, describeDraft } from '../lib/draft.ts';
import type { Control } from '../../shared/fields.ts';
import { NOT_RECORDED, choicesOf, describe } from '../../shared/format.ts';
import type { Records } from '../lib/records.ts';
import { FieldButton, Hints, LineField, Unseen, linked, useLocked } from './forms.tsx';
import { Input } from './ui/input.tsx';
import { NativeSelect, NativeSelectOption } from './ui/native-select.tsx';
import { Textarea } from './ui/textarea.tsx';

export type ControlProps = {
  control: Control; draft: Draft; error: string | undefined;
  /** Which entry of a list the error is about, counted from 0. */
  wrongEntry?: number | undefined;
  onChange: (draft: Draft) => void;
  /** What is stored. undefined: nothing, or a sensitive value that this form doesn't have. */
  stored: unknown;
  isNew: boolean; records: Records | undefined; orgs: string[];
};

/** One control of a form, of the kind that its field needs. */
export function ControlField(props: ControlProps) {
  const { control, isNew } = props;
  if (control.isSensitive && !isNew) return <SensitiveField {...props} />;
  if (control.input === 'list') return <ListField {...props} />;
  if (control.input === 'line' || control.input === 'date' || control.input === 'text') return <TextField {...props} />;
  return <ChoiceField {...props} />;
}

const labelOf = ({ label, isRequired }: Control) => (isRequired ? `${label} (required)` : label);
const isAddress = (key: string) => WEB_LINKS.includes(key) || key === 'link';
/** Not a word, so the browser must not remember it, correct it or send it somewhere to be checked. */
const PLAIN = { spellCheck: false, autoCapitalize: 'none', autoCorrect: 'off' };

function TextField({ control, draft, stored, error, onChange }: ControlProps) {
  const id = useId();
  const isLocked = useLocked();
  const text = typeof draft === 'string' ? draft : '';
  const { key, input, isSensitive } = control;
  const plain = isAddress(key) || isSensitive ? PLAIN : {};
  const field = input !== 'text'
    ? <LineField name={key} label={labelOf(control)} hint={control.hint} error={error} value={text} onType={onChange} {...plain} {...(input === 'date' && { type: 'date' as const, max: '9999-12-31' })} {...(isAddress(key) && { inputMode: 'url' as const })} />
    : (
      <div className="min-w-0">
        <label htmlFor={id} className="mb-1 block font-medium">{labelOf(control)}</label>
        <Textarea id={id} name={key} value={text} readOnly={isLocked} autoComplete="off" {...linked(id, control.hint || stored === '', error)} {...plain} onChange={(event) => onChange(event.target.value)} />
        <Hints id={id} hint={hintWithEmpty(control.hint, stored, draft)} error={error} />
      </div>
    );
  if (stored !== '' || draft !== '') return field;
  return <div>{field}<FieldButton className="mt-2 h-auto min-h-11 py-2 whitespace-normal" onClick={() => onChange(null)}>{`Change ${control.label} to “${NOT_RECORDED}”`}</FieldButton></div>;
}
/** Empty text and nothing look the same in a field, but not in the record. */
const hintWithEmpty = (hint: string | undefined, stored: unknown, draft: Draft): ReactNode => {
  const state = stored !== '' ? '' : draft === '' ? 'Recorded as empty.' : draft === null ? 'Changes from empty to “Not recorded”.' : '';
  return [hint, state].filter(Boolean).join(' ') || undefined;
};

type Option = { value: string; text: string };
function ChoiceField({ control, draft, error, onChange, records, orgs, isNew }: ControlProps) {
  const id = useId();
  const { key, input, isRequired, hint } = control;
  const value = typeof draft === 'string' ? draft : '';
  const groups = optionsOf(input, key, records, orgs);
  const isMissing = value !== '' && !groups.some(({ options }) => options.some((option) => option.value === value));
  // What the database fills in is always there, so it can't be cleared.
  const none = isRequired ? (value && !isNew ? undefined : 'Choose…') : defaultOf(key) !== null ? undefined : NOT_RECORDED;
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block font-medium">{labelOf(control)}</label>
      <NativeSelect id={id} name={key} className="w-full" value={value} disabled={useLocked()} {...linked(id, hint, error)} onChange={(event) => onChange(event.target.value || null)}>
        {none && <NativeSelectOption value="">{none}</NativeSelectOption>}
        {/* Such as an archived vendor. The record keeps it until someone chooses another one. */}
        {isMissing && <NativeSelectOption value={value}>{`${describeDraft(control, draft, records)} (archived or not found)`}</NativeSelectOption>}
        {groups.map(({ label, options }) => {
          const list = options.map((option) => <NativeSelectOption key={option.value} value={option.value}>{option.text}</NativeSelectOption>);
          return label ? <optgroup key={label} label={label} className="bg-[Canvas] text-[CanvasText]">{list}</optgroup> : list;
        })}
      </NativeSelect>
      <Hints id={id} hint={hint} error={error} />
    </div>
  );
}
function optionsOf(input: Control['input'], key: string, records: Records | undefined, orgs: string[]): { label?: string; options: Option[] }[] {
  const named = (map: Map<string, { id?: string | undefined; name: string; archived: 0 | 1 }> | undefined, prefix = ''): Option[] =>
    [...(map?.values() ?? [])].filter((record) => !record.archived).map((record) => ({ value: `${prefix}${record.id}`, text: record.name })).sort((a, b) => a.text.localeCompare(b.text, 'en'));
  switch (input) {
    case 'vendor': return [{ options: named(records?.vendors) }];
    case 'end': return [{ label: 'Vendors', options: named(records?.vendors, 'vendor:') }, { label: 'Systems', options: named(records?.systems, 'system:') }];
    case 'org': return [{ options: orgs.map((org) => ({ value: org, text: org })) }];
    default: return [{ options: choicesOf(key).map((value) => ({ value, text: describe(key, value) })) }];
  }
}

/** Fields that belong together, with one label. */
const Group = ({ id, label, hint, error, children }: { id: string; label: string; hint?: string | undefined; error: string | undefined; children: ReactNode }) => (
  <div role="group" aria-labelledby={`${id}-label`} className="min-w-0" {...linked(id, hint, error)}>
    <p id={`${id}-label`} className="mb-1 font-medium">{label}</p>
    {hint && <p id={`${id}-hint`} className="mb-2 text-sm text-muted-foreground">{hint}</p>}
    {children}
    <Hints id={id} error={error} />
  </div>
);

/** Each entry has its own field, so an entry can hold a comma, a quote or a line of its own. */
function ListField({ control, draft, error, wrongEntry, onChange }: ControlProps) {
  const id = useId();
  const group = useRef<HTMLDivElement>(null);
  /** The entry that gets the focus next. */
  const next = useRef<number>(undefined);
  const isLocked = useLocked();
  const entries = Array.isArray(draft) ? draft : [];
  useEffect(() => {
    if (next.current === undefined) return;
    const inputs = group.current!.querySelectorAll('input');
    (inputs[Math.min(next.current, inputs.length - 1)] ?? group.current!.querySelector('button'))?.focus();
    next.current = undefined;
  });
  const add = () => { next.current = entries.length; onChange([...entries, '']); };
  const onKey = (event: KeyboardEvent) => {
    // Enter would save the form. On a phone, it is the key that goes on to the next entry. An input method uses it to choose a word.
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!isLocked) add();
  };
  return (
    <Group id={id} label={control.label} hint={control.hint} error={error}>
      <div ref={group} className="grid gap-2">
        {entries.map((entry, i) => (
          <div key={i} className="flex items-center gap-2">
            {/* A message names an entry by its number. A screen reader has it in the name of the field. */}
            <span aria-hidden className="min-w-4 shrink-0 text-right text-sm text-muted-foreground tabular-nums">{i + 1}</span>
            <Input
              name={control.key} aria-label={`${control.label}, entry ${i + 1}`} value={entry} readOnly={isLocked} autoComplete="off" enterKeyHint="next" onKeyDown={onKey}
              {...linked(id, undefined, i === wrongEntry ? error : undefined)}
              {...(isAddress(control.key) && { ...PLAIN, inputMode: 'url' as const })}
              onChange={(event) => onChange(entries.with(i, event.target.value))}
            />
            <FieldButton
              onClick={() => { next.current = i; onChange(entries.toSpliced(i, 1)); }}
            >
              Remove<Unseen>{`${entry.trim() || `entry ${i + 1}`} from ${control.label}`}</Unseen>
            </FieldButton>
          </div>
        ))}
        <FieldButton className="justify-self-start" onClick={add}>Add an entry<Unseen>{`to ${control.label}`}</Unseen></FieldButton>
      </div>
    </Group>
  );
}

/**
 * A stored sensitive value isn't in the form, so it can only be kept, replaced or cleared. A draft of
 * undefined keeps it, null clears it, and text replaces it.
 */
function SensitiveField(props: ControlProps) {
  const { control, draft, stored, onChange, error } = props;
  const id = useId();
  const group = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    group.current!.querySelector<HTMLElement>('input, textarea, button')?.focus();
  });
  const choose = (next: Draft) => { moved.current = true; onChange(next); };
  const { label } = control;
  const buttons = 'flex flex-wrap gap-3';
  const keep = <FieldButton onClick={() => choose(undefined)}>Keep the stored value<Unseen>{`of ${label}`}</Unseen></FieldButton>;
  if (stored === null) return <div role="group" aria-label={label}><TextField {...props} /></div>;
  if (typeof draft === 'string') {
    return <div ref={group} role="group" aria-label={label} className="grid justify-items-stretch gap-2"><TextField {...props} stored={undefined} /><div>{keep}</div></div>;
  }
  return (
    <div ref={group}>
      <Group id={id} label={label} error={error}>
        {draft === null ? <><p className="mb-2">The stored value will be cleared.</p>{keep}</> : (
          <>
            {/* Only /api/sensitive tells whether a connection has one, and asking it is recorded as a view. */}
            <p className="mb-2">{stored === undefined ? "A value may be stored. It isn't shown here." : "A value is stored. It isn't shown here."}</p>
            <div className={buttons}>
              <FieldButton onClick={() => choose('')}>Replace<Unseen>{label}</Unseen></FieldButton>
              {!control.isRequired && <FieldButton onClick={() => choose(null)}>Clear<Unseen>{label}</Unseen></FieldButton>}
            </div>
          </>
        )}
      </Group>
    </div>
  );
}
