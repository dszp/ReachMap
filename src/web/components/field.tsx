import { useId } from 'react';
import type { ObservationEntry } from '../../shared/api.ts';
import { CLASSES } from '../../shared/model.ts';
import { isSameValue, reportText } from '../../shared/reported.ts';
import type { StoredRecord } from '../lib/draft.ts';
import { labelOf } from '../../shared/fields.ts';
import { type FieldValue, formatDay } from '../../shared/format.ts';
import { Entry } from './field-list.tsx';
import { DIFFERS } from './report-note.tsx';
import { type EditableRecord, UseValue } from './use-value.tsx';
import { Value } from './value.tsx';

type Props = EditableRecord & { field: string; observations: ObservationEntry[] };
const valueOf = (record: StoredRecord, field: string) => (record[field] ?? null) as FieldValue;

/** A recorded field, and what each source reported about it. */
export const Field = (props: Props) => (
  <Entry label={labelOf(props.entity, props.field)}>
    <Value field={props.field} value={valueOf(props.record, props.field)} />
    <Reports {...props} />
  </Entry>
);

export const Reports = ({ observations, ...props }: Props) =>
  observations.filter((report) => report.field === props.field).map((report) => <Report key={report.id} report={report} {...props} />);

/** The fields that a source reported about and that the page doesn't have among `shown`, so that no report is left out. */
export const OtherReports = ({ shown, ...props }: Omit<Props, 'field'> & { shown: readonly string[] }) =>
  CLASSES[props.entity].ordinary.filter((field) => !shown.includes(field) && props.observations.some((report) => report.field === field))
    .map((field) => <Field key={field} field={field} {...props} />);

/** What a source reported about a field, beside the recorded value. */
function Report({ report: { source, value, observedAt }, field, ...of }: Omit<Props, 'observations'> & { report: ObservationEntry }) {
  const id = useId();
  const when = `on ${formatDay(observedAt)}`;
  const agrees = isSameValue(field, valueOf(of.record, field), value);
  return (
    <>
      <p id={id} tabIndex={-1} className={agrees ? 'mt-1 text-sm text-muted-foreground' : DIFFERS}>
        {agrees ? `${source} reported the same, ${when}` : `${reportText(field, source, value)}, ${when}`}
      </p>
      {!agrees && <UseValue of={of} field={field} source={source} reported={value} when={when} describedBy={id} />}
    </>
  );
}
