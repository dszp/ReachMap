import { useEffect, useId, useRef } from 'react';
import { formatMoment } from '../../shared/format.ts';
import { useLocked } from './forms.tsx';

/** A field that the person changed, on a record that someone else changed in the meantime. */
export type ConflictField = {
  key: string; label: string;
  /** Both values, in words. A list has its entries. */
  mine: string | string[]; stored: string | string[];
  /** Who changed this field, if anyone did. */
  by: { actor: string; at: string } | undefined;
  choice: 'mine' | 'stored' | undefined;
  /** What is wrong with the choice. */
  error: string | undefined;
};

/** Lets the person choose, for each field that they changed, between what they typed and what is stored now. */
export function ConflictNotice({ fields, archivedBy, onChoose }: {
  fields: ConflictField[];
  /** Who archived the record in the meantime, if someone did. */
  archivedBy: string | undefined; onChoose: (key: string, choice: 'mine' | 'stored') => void;
}) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div ref={ref} role="group" aria-labelledby={id} tabIndex={-1} className="grid grid-cols-1 gap-4 rounded-lg border-2 border-notice bg-notice-surface px-4 py-3">
      <div>
        <p id={id} className="font-semibold">This record was changed after you opened it</p>
        <p className="mt-1">{fields.length ? 'Choose a value for each field, then save again.' : 'Check the form, then save again.'} The fields that you didn’t change have their current values.</p>
        {archivedBy && <p className="mt-1 wrap-anywhere">{`${archivedBy} archived this record. Saving does not restore it.`}</p>}
      </div>
      {fields.map((field) => <Choice key={field.key} field={field} onChoose={(choice) => onChoose(field.key, choice)} />)}
    </div>
  );
}

function Choice({ field: { label, mine, stored, by, choice, error }, onChoose }: { field: ConflictField; onChoose: (choice: 'mine' | 'stored') => void }) {
  const id = useId();
  const isLocked = useLocked();
  const options = [['mine', 'What you typed', mine], ['stored', 'What is stored now', stored]] as const;
  return (
    <fieldset aria-describedby={`${id}-by${error ? ` ${id}-error` : ''}`} className="min-w-0">
      <legend className="font-medium">{label}</legend>
      <p id={`${id}-by`} className="text-sm wrap-anywhere">{by ? `${by.actor} changed this on ${formatMoment(by.at)}.` : 'Nobody else changed this.'}</p>
      {options.map(([value, text, shown]) => (
        <label key={value} className="flex min-h-11 items-center gap-3 py-1">
          <input type="radio" name={id} checked={choice === value} disabled={isLocked} aria-invalid={error ? true : undefined} className="size-5 shrink-0 accent-primary" onChange={() => onChoose(value)} />
          <span className="min-w-0 whitespace-pre-wrap wrap-anywhere">{Array.isArray(shown) ? [`${text}:`, ...shown].join('\n') : `${text}: ${shown}`}</span>
        </label>
      ))}
      {error && <p id={`${id}-error`} className="text-sm font-medium text-destructive">{error}</p>}
    </fieldset>
  );
}
