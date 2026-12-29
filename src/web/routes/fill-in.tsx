import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { countOf, formatDay } from '../../shared/format.ts';
import type { FieldError } from '../../shared/model.ts';
import { type Answer, QUESTION_KINDS, type Question, answerPatch } from '../../shared/questions.ts';
import { EndLink } from '../components/end-link.tsx';
import { FilterField } from '../components/filter-field.tsx';
import { LineField, Notice, OutcomeNotice } from '../components/forms.tsx';
import { Page } from '../components/page.tsx';
import { Loading } from '../components/states.tsx';
import { Button } from '../components/ui/button.tsx';
import { type Change, type Outcome, useSend } from '../lib/change.ts';
import type { StoredRecord } from '../lib/draft.ts';
import { useKept } from '../lib/kept.tsx';
import { FILL_IN, FILL_IN_START, type FillInView, type Undo, flat, questionsIn } from '../lib/questions.ts';
import { meQuery } from '../lib/queries.ts';
import { type Records, useRecords } from '../lib/records.ts';
import { MapFailed } from './-parts/failed.tsx';

export const Route = createFileRoute('/fill-in')({ component: FillInPage });


const recordOf = (records: Records, { entity, recordId }: Undo): StoredRecord | undefined => (entity === 'vendor' ? records.vendors.get(recordId) : entity === 'system' ? records.systems.get(recordId) : entity === 'connection' ? records.connections.get(recordId)
  : (entity === 'vendor_use' ? flat(records.usesOfVendor) : [...flat(records.dataOfVendor), ...flat(records.dataOfSystem)]).find(({ id }) => id === recordId));

function FillInPage() {
  const state = useRecords(() => false);
  return (
    <Page kind="To fill in" title="To fill in">
      <p className="mt-2">Each question is about something that nobody has confirmed. An answer is saved when you select it.</p>
      {state.data ? <Queue records={state.data} /> : state.error ? <MapFailed state={state} /> : <Loading />}
    </Page>
  );
}

function Queue({ records }: { records: Records }) {
  const [view, change] = useKept<FillInView>(FILL_IN, FILL_IN_START);
  const { data: me } = useQuery(meQuery);
  const { isSending, send, again } = useSend();
  const [outcome, setOutcome] = useState<Outcome>();
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [said, setSaid] = useState('');
  /** What to do once the change that is on its way is saved. */
  const onSaved = useRef<() => void>(() => {});
  const all = useMemo(() => questionsIn(records), [records]);
  const vendors = useMemo(() => [...new Map(all.flatMap(({ vendor }) => (vendor ? [[vendor.id!, vendor.name] as const] : [])))].sort(([, a], [, b]) => a.localeCompare(b)), [all]);
  const isShown = (question: Question) => (!view.vendor || question.vendor?.id === view.vendor) && (!view.kind || question.kind === view.kind);
  const placeOf = ({ id }: Question) => view.later.lastIndexOf(id);
  const left = all.filter(isShown).sort((a, b) => placeOf(a) - placeOf(b));
  const question = left[0];
  const last = view.undo.at(-1);

  const settle = (result: Outcome | undefined) => {
    if (!result) return;
    setErrors(result.kind === 'invalid' ? result.errors : []);
    setOutcome(result.kind === 'saved' || result.kind === 'invalid' ? undefined : result);
    if (result.kind === 'saved') onSaved.current();
  };
  const save = async (what: Change, then: () => void) => {
    onSaved.current = then;
    settle(await send(what));
  };
  const answer = (given: Answer, note: string, details: string) => {
    const { id, entity, record, text } = question!;
    const patch = answerPatch(question!, given, { note, details, by: me!.actor, day: formatDay(new Date().toISOString()) });
    const putOff = given === 'not-sure' ? { later: [...view.later.filter((one) => one !== id), id] } : {};
    if (!patch) {
      change(putOff);
      setSaid('Moved to the end. Nothing was saved.');
      return;
    }
    const before = Object.fromEntries(Object.keys(patch).map((field) => [field, (record as Record<string, unknown>)[field]]));
    void save({ entity, base: record, patch, reason: `To fill in: ${text}`.slice(0, 500) }, () => {
      change({ ...putOff, undo: [...view.undo, { entity, recordId: record.id!, before, about: text }] });
      setSaid(given === 'not-sure' ? 'Saved as not sure yet, and moved to the end.' : 'Saved.');
    });
  };
  const undo = () => {
    const base = recordOf(records, last!);
    if (!base) return;
    void save({ entity: last!.entity, base, patch: last!.before, reason: `Undone: ${last!.about}`.slice(0, 500) }, () => {
      change({ undo: view.undo.slice(0, -1) });
      setSaid('Undone. The question is back.');
    });
  };

  return (
    <>
      <div role="search" className="mt-4 flex flex-wrap items-end gap-3">
        <FilterField label="Question" value={view.kind} options={Object.entries(QUESTION_KINDS).map(([value, text]) => ({ value, text }))} onChoose={(kind) => change({ kind })} />
        <FilterField label="Vendor" value={view.vendor} options={vendors.map(([value, text]) => ({ value, text }))} onChoose={(vendor) => change({ vendor })} />
      </div>
      <p className="mt-4 font-medium" aria-live="polite">{`${countOf(left.length, 'question')} left${left.length === all.length ? '' : ` of ${all.length}`}`}</p>
      <div className="mt-3 grid gap-3">
        <OutcomeNotice outcome={outcome} onAgain={() => void again().then(settle)} />
        {outcome?.kind === 'conflict' && <Notice about={outcome}><p>Not saved, because this record was changed first. The question now shows the current values.</p></Notice>}
        {errors.length > 0 && <Notice about={errors}>{errors.map(({ field, message }) => <p key={`${field}/${message}`}>{message}</p>)}</Notice>}
      </div>
      {question ? <Card key={question.id} question={question} isBusy={isSending || !me || outcome?.kind === 'unsure'} isFirst={!said} onAnswer={answer} />
        : <p className="mt-4">{all.length ? 'No question matches these filters.' : 'Every question has an answer.'}</p>}
      <div className="mt-4 flex min-h-11 flex-wrap items-center gap-3">
        {last && <Button variant="outline" disabled={isSending || outcome?.kind === 'unsure'} className="disabled:opacity-60" onClick={undo}>Undo the last answer</Button>}
        <p role="status">{isSending ? 'Saving…' : said}</p>
      </div>
      {last && <p className="text-sm text-muted-foreground wrap-anywhere">{`Last answered: ${last.about}`}</p>}
    </>
  );
}

function Card({ question, isBusy, isFirst, onAnswer }: { question: Question; isBusy: boolean; isFirst: boolean; onAnswer: (answer: Answer, note: string, details: string) => void }) {
  const { vendor, entity, kind, text, options, typed, detail, evidence, suggestion } = question;
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [note, setNote] = useState('');
  const [address, setAddress] = useState('');
  const [details, setDetails] = useState(() => (detail && (question.record as Record<string, unknown>)[detail.field] as string | null) ?? '');
  const [isTyping, setTyping] = useState(false);
  // The button that had the focus is gone. The first question leaves it where it is.
  useEffect(() => { if (!isFirst) heading.current?.focus(); }, [isFirst]);
  const isDisabled = { disabled: isBusy, className: 'h-auto min-h-11 whitespace-normal py-2 disabled:opacity-60' };
  return (
    <section aria-labelledby={id} className="card mt-3">
      <p className="text-muted-foreground">{QUESTION_KINDS[kind]}{vendor && <>{' · '}<EndLink end={{ entity: 'vendor', id: vendor.id!, name: vendor.name, archived: false }} /></>}</p>
      <h2 id={id} ref={heading} tabIndex={-1} className="mt-1 text-xl font-semibold outline-none wrap-anywhere">{text}</h2>
      <h3 className="mt-3 font-medium">What is known</h3>
      {evidence.length ? <ul className="mt-1 list-disc pl-5">{evidence.map((line) => <li key={line} className="whitespace-pre-line wrap-anywhere">{line}</li>)}</ul> : <p className="mt-1">Nothing is recorded that helps.</p>}
      {suggestion && <p className="mt-3 rounded-lg border border-input px-3 py-2"><span className="font-medium">{`Suggested: ${suggestion.label}.`}</span>{` ${suggestion.why} It is not saved until you select it.`}</p>}
      <div className="mt-4 grid gap-3">
        {detail && <LineField name="details" label={detail.label} hint={detail.hint} value={details} onType={setDetails} />}
        <LineField name="note" label="Note (optional)" hint={typed ? 'Saved with No.' : `Saved with your answer${entity === 'connection' ? ', in the details of the access' : ''}. Don’t enter the name of a client.`} value={note} onType={setNote} />
        {isTyping && typed && (
          <form className="grid gap-3" onSubmit={(event) => { event.preventDefault(); if (address.trim()) onAnswer({ typed: address }, note, details); }}>
            <LineField name="address" label={typed.ask} value={address} onType={setAddress} {...(typed.field === 'statusPages' && { inputMode: 'url' as const })} spellCheck={false} autoCapitalize="none" />
            <div><Button type="submit" disabled={isBusy || !address.trim()} className="disabled:opacity-60">Save</Button></div>
          </form>
        )}
        <div className="flex flex-wrap gap-3">
          {typed && !isTyping && <Button variant="outline" {...isDisabled} onClick={() => setTyping(true)}>{typed.label}</Button>}
          {options.map((option) => (
            <Button key={option.label} variant={option.label === suggestion?.label ? 'default' : 'outline'} {...isDisabled} onClick={() => onAnswer({ option }, note, details)}>{option.label}</Button>
          ))}
          <Button variant="ghost" {...isDisabled} onClick={() => onAnswer('not-sure', note, details)}>Not sure yet</Button>
        </div>
      </div>
      <p className="mt-3 text-sm text-muted-foreground">Not sure yet keeps it unknown and moves the question to the end.</p>
    </section>
  );
}
