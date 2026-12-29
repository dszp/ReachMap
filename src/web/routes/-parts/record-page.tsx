import type { ReactNode } from 'react';
import { ArchivedToggle } from '../../components/filter-field.tsx';
import { RecordNotFound } from '../../components/not-found.tsx';
import { Page } from '../../components/page.tsx';
import { Loading } from '../../components/states.tsx';
import { useEditing, useSteady } from '../../lib/editing.tsx';
import { useKept } from '../../lib/kept.tsx';
import { type Records, type RecordsState, useRecords } from '../../lib/records.ts';
import { ArchivedFailed, ArchivedLoading, MapFailed } from './failed.tsx';

export type Shown = {
  records: Records;
  /** Until they are 'loaded', something archived can exist that `records` doesn't have. */
  archived: RecordsState['archived'];
  /** True if archived records are asked for. */
  showsAll: boolean;
  /** Leaves out archived records, unless they are asked for. */
  shown: <T extends { archived: 0 | 1 }>(list: T[] | undefined) => T[];
  /** How many archived ones `shown` left out of a list, or undefined while some may not be loaded. */
  leftOut: (all: unknown[] | undefined, shown: unknown[]) => number | undefined;
};

/**
 * The page of a vendor or a system. Finds the record among the current and the archived ones, then shows `children` for it.
 * `needsArchived` says whether the page needs the archived ones for more than that, and `effect` what is wrong without them.
 * `showsAll` is true if the page shows archived records.
 */
export function RecordPage<T extends { name: string; archived: 0 | 1 }>({ entity, id, find, needsArchived, effect, children }: {
  entity: 'vendor' | 'system'; id: string; find: (records: Records) => T | undefined;
  needsArchived: (current: Records) => boolean; effect: (showsAll: boolean) => string;
  children: (record: T, shown: Shown) => ReactNode;
}) {
  const [{ showsArchived }, change] = useKept(`${entity}/${id}`, { showsArchived: false });
  // A record that was just archived is still among the current ones, but what belongs to it isn't.
  const newest = useRecords((current) => showsArchived || find(current)?.archived !== 0 || needsArchived(current));
  const state = useSteady(newest, newest.data !== undefined && newest.archived !== 'loading');
  const isEditing = useEditing().current !== null;
  const kind = entity === 'vendor' ? 'Vendor' : 'System';
  const record = state.data && find(state.data);
  if (!record || !state.data) {
    if (state.archived === 'loaded') return <RecordNotFound noun={entity} />;
    const failed = state.error && !state.data ? <MapFailed state={state} /> : state.archived === 'failed' ? <ArchivedFailed state={state} /> : undefined;
    return <Page kind={kind} title={kind}>{failed ?? <Loading />}</Page>;
  }
  // Everything that belonged to an archived record is archived too, so without it the page would look empty.
  const showsAll = showsArchived || record.archived === 1;
  return (
    <Page kind={kind} title={record.name}>
      {record.archived === 1 && <p className="mt-2 font-medium">{`This ${entity} is archived.`}</p>}
      {/* The page stays as it is while a form is open. */}
      {record.archived === 0 && !isEditing && <ArchivedToggle checked={showsArchived} onToggle={(checked) => change({ showsArchived: checked })} />}
      {state.archived === 'loading' && <ArchivedLoading effect={effect(showsAll)} />}
      {state.archived === 'failed' && <ArchivedFailed state={state} effect={effect(showsAll)} />}
      {children(record, {
        records: state.data, archived: state.archived, showsAll, shown: (list = []) => (showsAll ? list : list.filter((entry) => !entry.archived)),
        leftOut: (all = [], shown) => (state.archived === 'loaded' ? all.length - shown.length : undefined),
      })}
    </Page>
  );
}
