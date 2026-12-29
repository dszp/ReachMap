import { useQueryClient } from '@tanstack/react-query';
import { useForm, useStore } from '@tanstack/react-form';
import { useEffect, useRef, useState } from 'react';
import { type FieldError, parse } from '../../shared/model.ts';
import { countRules } from '../../shared/counts.ts';
import { ApiProblem, postCount } from '../lib/api.ts';
import { type Outcome, useOnce } from '../lib/change.ts';
import { isSame, today } from '../lib/draft.ts';
import { useOpenForm } from '../lib/editing.tsx';
import { checkSignIn } from '../lib/queries.ts';
import { showCount } from '../lib/saved.ts';
import { FormFrame, LineField, Notice, OutcomeNotice, errorOf, focusFirstProblem } from './forms.tsx';

/** "1,200" is a number as this app writes it. Other text, such as "1.5" or "1e3", is not a count. */
const toCount = (text: string) => (/^(\d+|\d{1,3}(,\d{3})+)$/.test(text.trim()) ? Number(text.replaceAll(',', '')) : NaN);

/** Adds a count. Counts are never edited: a new one takes the place of the last one by a person. */
export function CountForm({ dataItemId, name }: { dataItemId: string; name: string }) {
  const client = useQueryClient();
  const { isSending, once } = useOnce();
  const [start] = useState(() => ({ count: '', countedOn: today(), source: '' }));
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [outcome, setOutcome] = useState<Outcome | 'no-answer'>();
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => { if (errors.length) focusFirstProblem(frame.current); }, [errors]);
  const form = useForm({ defaultValues: start, onSubmit: ({ value }) => once(() => submit(value)) });
  const isUnsaved = useStore(form.store, (state) => !isSame(state.values, start));
  const { close } = useOpenForm({ isUnsaved, isSent: isSending || outcome === 'no-answer' });

  async function submit({ count, countedOn, source }: typeof start) {
    setOutcome(undefined);
    const input = parse(countRules(today), { dataItemId, count: toCount(count), countedOn, source });
    if (!input.ok) return setErrors(input.errors);
    setErrors([]);
    try {
      const result = await postCount(input.value);
      if (!result.ok) return setErrors(result.errors);
      showCount(client, input.value);
      close('Saved.');
    } catch (error) {
      if (!(error instanceof ApiProblem)) throw error;
      checkSignIn(client);
      setOutcome(error.mayHaveRun ? 'no-answer' : { kind: 'refused', problem: error });
    }
  }
  const field = (key: keyof typeof start, label: string, more: Partial<Parameters<typeof LineField>[0]> = {}) => (
    <form.Field name={key}>
      {({ state, handleChange }) => <LineField name={key} label={label} value={state.value} error={errorOf(errors, key)} onType={(text) => { handleChange(text); setErrors((before) => before.filter((error) => error.field !== key)); }} {...more} />}
    </form.Field>
  );
  const others = errors.filter((error) => !(error.field in start));
  return (
    <div ref={frame}>
      <FormFrame
        title={`Add a count of ${name}`} isSending={isSending}
        submit="Save" onSubmit={() => void form.handleSubmit()}
        // The server skips a count that is the same as the newest one for its date and source.
        notice={outcome === 'no-answer' ? <Notice><p>No answer came, so the count may have been saved. You can save again. It isn't added twice, unless someone added another count in between.</p></Notice> : <OutcomeNotice outcome={outcome} />}
      >
        {others.length > 0 && <Notice>{others.map(({ message }) => <p key={message}>{message}</p>)}</Notice>}
        {field('count', 'Count (required)', { inputMode: 'numeric' })}
        {field('countedOn', 'Counted on (required)', { type: 'date', max: start.countedOn })}
        {field('source', 'How it was counted (required)', { hint: 'Such as “Export” or “Counted by hand”.' })}
      </FormFrame>
    </div>
  );
}
