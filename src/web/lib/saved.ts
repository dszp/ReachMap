import type { Query, QueryClient } from '@tanstack/react-query';
import type { CountEntry, CountRequest } from '../../shared/api.ts';
import { CLASSES, isOrdinary } from '../../shared/model.ts';
import { defaultOf } from '../../shared/values.ts';
import type { Change } from './change.ts';
import { type Saved, archivedQuery, historyQuery, mapQuery, meQuery, refresh, savedQuery } from './queries.ts';
import { LIST_OF } from './records.ts';

// What the pages show between "Saved." and the moment when everything has loaded again, because old
// values would look like the current ones. The lists that were loaded stay as they are: the saved
// record goes beside them, and useRecords puts it over older copies. What can't be worked out here
// is dropped, so that its place says that it is loading.

type Values = Record<string, unknown>;

/**
 * The whole record after a change. It is built from the record that the change was sent for, and
 * never from a copy in a list: that copy can be older, and an old value under the new version would
 * let the next edit undo someone else's change without a conflict.
 */
function savedRecord({ entity, base, patch }: Change, { id, version }: { id: string; version: number }): Saved['record'] {
  const before = (field: string) => (base ? base[field] : defaultOf(field));
  const values: Values = 'archived' in patch ? {} : Object.fromEntries(Object.entries(patch).filter(([field]) => isOrdinary(entity, field)));
  const archived = 'archived' in patch ? (patch.archived ? 1 : 0) : base?.archived === 1 ? 1 : 0;
  return { ...Object.fromEntries(CLASSES[entity].ordinary.map((field) => [field, before(field)])), ...values, id, version, archived };
}

/** Shows a change that was saved, and loads everything again in the background. */
export function showSaved(client: QueryClient, change: Change, result: { id: string; version: number }): void {
  const { entity, base, patch } = change;
  if (entity !== 'credential') {
    const record = savedRecord(change, result);
    /** When the list that has to have a record had last loaded. */
    const loadedAtOf = ({ archived }: Saved['record']) => client.getQueryState((archived ? archivedQuery : mapQuery).queryKey)?.dataUpdatedAt ?? 0;
    const isIt = (other: { id?: string | undefined }) => other.id === record.id;
    const lists = [mapQuery, archivedQuery].map((query) => client.getQueryData(query.queryKey));
    // An answer can come after that to a later change, or after a list that has a later change.
    const isOld = lists.some((map) => (map?.[LIST_OF[entity]] as Saved['record'][] | undefined)?.some((copy) => isIt(copy) && copy.version > record.version));
    client.setQueryData(savedQuery.queryKey, (all = []) => {
      const before = all.find((entry) => entry.entity === entity && isIt(entry.record));
      if (isOld || (before && before.record.version > record.version && before.loadedAt === loadedAtOf(before.record))) return all;
      const counts = entity === 'data_item' && {
        counts: lists.map((map) => map?.dataItems.find(isIt)?.counts).find(Boolean) ?? before?.counts ?? [],
      };
      return [...all.filter((entry) => entry !== before), { entity, record, loadedAt: loadedAtOf(record), ...counts }];
    });
  }
  // The number of credentials is with the record that they belong to, and an archived one doesn't count.
  const isCounted = entity === 'credential' && (base === null || 'archived' in patch);
  const history = historyQuery(entity, result.id).queryKey;
  const isUnknown = ({ queryKey }: Query) => history.every((part, i) => queryKey[i] === part)
    || (isCounted && queryKey[0] === 'record' && (queryKey[1] === 'connection' || queryKey[1] === 'vendor_use'));
  void client.resetQueries({ predicate: isUnknown });
  refresh(client, isUnknown);
}

/** The same for a count. */
export function showCount(client: QueryClient, { dataItemId, count, countedOn, source }: CountRequest): void {
  const actor = client.getQueryData(meQuery.queryKey)?.actor ?? '';
  // The server gives a real ID, and an ID here only tells the entries apart.
  const added: CountEntry = { id: 0, count, countedOn, source, kind: 'person', actor, recordedAt: new Date(Date.now()).toISOString() };
  const isSameSource = (entry: CountEntry) => entry.kind === 'person' && entry.source === source;
  const withCount = (counts: CountEntry[]) => {
    // As on the server: for each source the one with the latest date, and of two for a date the one that was added last.
    if (counts.some((entry) => isSameSource(entry) && entry.countedOn > countedOn)) return counts;
    return [added, ...counts.filter((entry) => !isSameSource(entry))].sort((a, b) => (a.countedOn < b.countedOn ? 1 : a.countedOn > b.countedOn ? -1 : 0));
  };
  // The map didn't load again, so the time when it did stays the same.
  const updatedAt = client.getQueryState(mapQuery.queryKey)?.dataUpdatedAt;
  client.setQueryData(mapQuery.queryKey, (map) => map && { ...map, dataItems: map.dataItems.map((item) => (item.id === dataItemId ? { ...item, counts: withCount(item.counts) } : item)) }, { updatedAt });
  // A kind of data that was just added is only there.
  client.setQueryData(savedQuery.queryKey, (all) => all?.map((entry) => (entry.record.id === dataItemId && entry.counts ? { ...entry, counts: withCount(entry.counts) } : entry)));
  refresh(client);
}
