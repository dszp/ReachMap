import { useEffect, useId, useRef, useState } from 'react';
import type { RecordEntity, RecordedValue } from '../../shared/api.ts';
import type { FieldError } from '../../shared/model.ts';
import { type Outcome, useSend } from '../lib/change.ts';
import { type StoredRecord, type Values, check, describeDraft, toDraft } from '../lib/draft.ts';
import { useEditing } from '../lib/editing.tsx';
import { useMay } from '../lib/may.ts';
import { controlsOf } from '../../shared/fields.ts';
import { useRecords } from '../lib/records.ts';
import { Entry, FieldList } from './field-list.tsx';
import { Notice, OutcomeNotice } from './forms.tsx';
import { Button } from './ui/button.tsx';

/** The record that a reported value can go into. */
export type EditableRecord = { entity: RecordEntity; record: StoredRecord };

const controlOf = (entity: RecordEntity, field: string) => controlsOf(entity, false).find(({ fields }) => fields.includes(field));

/** The change that takes over a reported value. A source reports text, and one field of an end without the other. */
function patchFor(entity: RecordEntity, field: string, value: RecordedValue): Values {
  const [first, second] = controlOf(entity, field)!.fields;
  const other = field === first ? second : first;
  return { [field]: field === 'priority' && value !== null ? Number(value) : value, ...(other && { [other]: null }) };
}

/** A button that shows the recorded and the reported value side by side, then replaces the one with the other. */
export function UseValue({ of: { entity, record }, field, source, reported, when, describedBy }: {
  of: EditableRecord; field: string; source: string; reported: RecordedValue; when: string;
  /** The ID of the sentence that says what was reported: several buttons can have the same name. */
  describedBy: string;
}) {
  const id = useId();
  const { current: openForm } = useEditing();
  const canEdit = useMay('edit');
  /** The record that is on screen while the panel is open. Its version is the one that is sent. */
  const [shown, setShown] = useState<StoredRecord>();
  const [isChanged, setChanged] = useState(false);
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [outcome, setOutcome] = useState<Outcome>();
  const { isSending, send, again } = useSend();
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const isOpen = shown !== undefined;
  const wasOpen = useRef(false);
  useEffect(() => {
    if (isOpen) panel.current?.focus();
    else if (wasOpen.current) button.current?.focus();
    wasOpen.current = isOpen;
  }, [isOpen]);
  // Closed by unmounting: the page then has the new value, and the source agrees with it.
  useEffect(() => () => { if (wasOpen.current) document.getElementById(describedBy)?.focus(); }, [describedBy]);
  const { data: records } = useRecords(() => false);
  const control = controlOf(entity, field);
  if (!canEdit) return null;
  // With an open form on the page, this would be a conflict with the person's own text.
  if (!control || record.archived === 1 || openForm !== null) return null;

  /** The name of a vendor or a system instead of its ID, and the whole of an end instead of one of its fields. */
  const textOf = (values: Values) => describeDraft(control, toDraft(control, values, false), records);
  const close = () => { setShown(undefined); setChanged(false); setErrors([]); setOutcome(undefined); };
  const settle = (result: Outcome | undefined) => {
    if (!result) return;
    setOutcome(undefined);
    if (result.kind === 'saved') close();
    else if (result.kind === 'conflict') { setShown(result.current.record); setChanged(true); }
    else if (result.kind === 'invalid') setErrors(result.errors);
    else setOutcome(result);
  };
  const replace = async () => {
    const reason = `Used the value from ${source}`;
    const checked = check(entity, patchFor(entity, field, reported), reason, shown!);
    setErrors(checked.errors);
    if (!checked.errors.length) settle(await send({ entity, base: shown!, patch: checked.patch, reason }));
  };
  if (!shown) return <div><Button ref={button} variant="outline" className="mt-2 print:hidden" aria-describedby={describedBy} onClick={() => setShown(record)}>Use this value</Button></div>;
  return (
    <div ref={panel} role="group" aria-labelledby={id} tabIndex={-1} className="mt-2 grid gap-3 rounded-lg border border-input p-3 outline-none print:hidden">
      <p id={id} className="font-medium">Replace the recorded value?</p>
      <OutcomeNotice outcome={outcome} onAgain={() => void again().then(settle)} />
      {isChanged && <Notice key={shown.version}><p>This record was changed after you opened it. Check the recorded value.</p></Notice>}
      {errors.length > 0 && <Notice>{errors.map(({ message }) => <p key={message}>{message}</p>)}</Notice>}
      <FieldList>
        <Entry label="Recorded now">{textOf(shown)}</Entry>
        <Entry label={`Reported by ${source} ${when}`}>{textOf(patchFor(entity, field, reported))}</Entry>
      </FieldList>
      <div className="flex flex-wrap gap-3">
        {outcome?.kind !== 'unsure' && <Button disabled={isSending} className="disabled:opacity-60" onClick={() => void replace()}>Replace</Button>}
        <Button variant="outline" disabled={isSending} className="disabled:opacity-60" onClick={close}>Cancel</Button>
      </div>
      <p role="status" className="empty:hidden">{isSending ? 'Saving…' : ''}</p>
    </div>
  );
}
