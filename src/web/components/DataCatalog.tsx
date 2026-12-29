import type { CountEntry } from '../../shared/api.ts';
import { formatDate, formatNumber } from '../../shared/format.ts';
import { doCountsDiffer, latestOf } from '../../shared/reported.ts';
import type { DataItem, End } from '../lib/records.ts';
import { CountForm } from './CountForm.tsx';
import { ArchivedMark, EndLink } from './end-link.tsx';
import { Field, OtherReports, Reports } from './field.tsx';
import { Entry } from './field-list.tsx';
import { HistoryOnDemand } from './History.tsx';
import { RecordActions } from './record-actions.tsx';
import { ReportsFailed, useReports } from './reports.tsx';
import { NotRecorded } from './value.tsx';

/** `system` is given where the page is about something else than the system that holds the data. */
export type HeldData = { item: DataItem; system?: End };

/** Side by side, because a difference can mean that something is missing from one of them. */
export function Counts({ counts, name }: { counts: CountEntry[]; name: string }) {
  if (!counts.length) return <NotRecorded />;
  const latest = latestOf(counts);
  return (
    <>
      <ul aria-label={`Counts of ${name}`} className="grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-2 md:grid-cols-[repeat(auto-fill,minmax(14rem,1fr))]">
        {latest.map(({ id, count, countedOn, source, kind }) => (
          <li key={id} className="rounded-lg border border-border px-3 py-2">
            <span className="block text-lg font-semibold">{formatNumber(count)}</span>
            <span className="block text-sm wrap-anywhere">{kind === 'person' ? 'counted by a person' : `from ${source}`}</span>
            <span className="block text-sm text-muted-foreground">{formatDate(countedOn)}</span>
            {kind === 'person' && <span className="block text-sm wrap-anywhere text-muted-foreground">{source}</span>}
          </li>
        ))}
      </ul>
      {doCountsDiffer(latest) && <p className="mt-2 border-l-4 border-notice pl-2 text-sm font-medium">The counts differ.</p>}
    </>
  );
}

const SHOWN = ['dataType', 'contents', 'sensitivity', 'about', 'evidence', 'notes'] as const;

/** One kind of data. What sources report about it isn't in the map, so each has a request of its own. */
function DataItemCard({ item, system }: HeldData) {
  const report = useReports('data_item', item.id!);
  const about = { entity: 'data_item', record: item, observations: report.observations } as const;
  return (
    <li className="card">
      <h3 className="font-semibold wrap-anywhere">{item.dataType}{item.archived === 1 && <ArchivedMark />}</h3>
      <Reports field="dataType" {...about} />
      <dl className="mt-2 grid gap-3 md:grid-cols-2">
        {system && <Entry label="Held in"><EndLink end={system} /></Entry>}
        <Field field="contents" {...about} />
        <Field field="sensitivity" {...about} />
        <Field field="about" {...about} />
        <Field field="evidence" {...about} />
        {/* The whole width: two counts must fit side by side. */}
        <Entry label="Count" isWide><Counts counts={item.counts} name={item.dataType} /></Entry>
        <Field field="notes" {...about} />
        <OtherReports shown={SHOWN} {...about} />
      </dl>
      <ReportsFailed report={report} />
      <RecordActions
        entity="data_item" record={item} name={item.dataType}
        more={[{ key: `count/${item.id}`, button: 'Add a count', of: `of ${item.dataType}`, form: () => <CountForm dataItemId={item.id!} name={item.dataType} /> }]}
      />
      <HistoryOnDemand entity="data_item" id={item.id!} name={item.dataType} />
    </li>
  );
}

/** What data is held, how sensitive it is and how much of it there is. */
export const DataCatalog = ({ data }: { data: HeldData[] }) => <ul className="grid grid-cols-1 gap-3">{data.map((held) => <DataItemCard key={held.item.id} {...held} />)}</ul>;
