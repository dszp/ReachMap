import { useQueries } from '@tanstack/react-query';
import { useState } from 'react';
import type { HistoryAnswer } from '../../shared/api.ts';
import { type Entity, HIDDEN } from '../../shared/values.ts';
import { labelOf } from '../../shared/fields.ts';
import { ACTION_LABELS, describe, formatMoment } from '../../shared/format.ts';
import { useMay } from '../lib/may.ts';
import { historyQuery } from '../lib/queries.ts';
import { Unseen } from './forms.tsx';
import { Entry } from './field-list.tsx';
import { Button } from './ui/button.tsx';
import { STEP, ShowMore } from './show-more.tsx';
import { LoadFailed, Loading } from './states.tsx';

/** `part` names the record where the history is about more than one. */
export type HistoryOf = { entity: Entity; id: string; part?: string };

/** Every change to some records, newest first. */
export function History({ records }: { records: HistoryOf[] }) {
  const queries = useQueries({ queries: records.map(({ entity, id }) => historyQuery(entity, id)) });
  const failed = queries.filter((query) => query.error && !query.data);
  const entries = queries.flatMap((query, i) => (query.data?.changes ?? []).map((change) => {
    const { entity, id, part } = records[i]!;
    return { ...change, key: `${entity}/${id}/${change.version}`, entity, part };
  })).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const isLoading = queries.some((query) => query.isPending);
  return (
    <>
      {failed.length > 0 && <LoadFailed what={entries.length ? "Part of the history didn't load." : "The history didn't load."} error={failed[0]!.error} onRetry={() => failed.forEach((query) => void query.refetch())} />}
      {isLoading ? <Loading /> : <HistoryList entries={entries} />}
      {!isLoading && !failed.length && !entries.length && <p>No history is recorded.</p>}
    </>
  );
}

/** The history of one record in a list, once someone asks for it. */
export function HistoryOnDemand({ entity, id, name }: { entity: Entity; id: string; name: string }) {
  const [isOpen, setOpen] = useState(false);
  if (!useMay('history')) return null;
  return (
    <div className="mt-3">
      <Button variant="ghost" className="-ml-4 print:hidden" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>{isOpen ? 'Hide history' : 'Show history'}<Unseen>{`of ${name}`}</Unseen></Button>
      {isOpen && <History records={[{ entity, id }]} />}
    </div>
  );
}

type HistoryEntry = HistoryAnswer['changes'][number] & { key: string; entity: Entity; part?: string | undefined };

function HistoryList({ entries }: { entries: HistoryEntry[] }) {
  const [limit, setLimit] = useState(STEP);
  return (
    <>
      <ol className="grid gap-3">
        {entries.slice(0, limit).map((entry) => (
          <li key={entry.key} className="card">
            <p className="font-medium wrap-anywhere">{`${ACTION_LABELS[entry.action]} by ${entry.actor}`}</p>
            <p className="text-sm text-muted-foreground">{entry.part ? `${entry.part}, ${formatMoment(entry.at)}` : formatMoment(entry.at)}</p>
            {entry.reason && <p className="mt-1 wrap-anywhere">{`Reason: ${entry.reason}`}</p>}
            {entry.fields.length > 0 && (
              <dl className="mt-2 grid gap-3">
                {entry.fields.map(({ field, old, new: after }) => (
                  <Entry key={field} label={labelOf(entry.entity, field)}>
                    {/* In a new record, every field was nothing before. */}
                    {entry.action !== 'create' && <p className="whitespace-pre-wrap">{`Before: ${describe(field, old)}`}</p>}
                    <p className="whitespace-pre-wrap">{`${entry.action === 'create' ? '' : 'After: '}${describe(field, after)}`}</p>
                    {/* Without this, the two would look like the same value. */}
                    {old === HIDDEN && after === HIDDEN && <p>The value changed. Hidden values are not shown in the history.</p>}
                  </Entry>
                ))}
              </dl>
            )}
          </li>
        ))}
      </ol>
      <ShowMore shown={Math.min(limit, entries.length)} total={entries.length} onShowMore={() => setLimit(limit + STEP)} />
    </>
  );
}
