import { type Query, QueryCache, QueryClient, queryOptions, skipToken } from '@tanstack/react-query';
import type { CountEntry, RecordEntity } from '../../shared/api.ts';
import type { Entity } from '../../shared/values.ts';
import { type ApiProblem, getArchived, getHistory, getMap, getMe, getRecord, postLookup } from './api.ts';

declare module '@tanstack/react-query' {
  interface Register { defaultError: ApiProblem }
}

const MINUTE = 60_000;

export const meQuery = queryOptions({ queryKey: ['me'], queryFn: ({ signal }) => getMe(signal) });
export const mapQuery = queryOptions({ queryKey: ['map'], queryFn: ({ signal }) => getMap(signal), staleTime: MINUTE });
export const archivedQuery = queryOptions({ queryKey: ['archived'], queryFn: ({ signal }) => getArchived(signal), staleTime: MINUTE });
export const recordQuery = <E extends RecordEntity>(entity: E, id: string) =>
  queryOptions({ queryKey: ['record', entity, id], queryFn: ({ signal }) => getRecord(entity, id, signal), staleTime: MINUTE });
export const historyQuery = (entity: Entity, id: string) =>
  queryOptions({ queryKey: ['history', entity, id], queryFn: ({ signal }) => getHistory(entity, id, signal), staleTime: MINUTE });
export const lookupQuery = (q: string) => queryOptions({ queryKey: ['lookup', q], queryFn: ({ signal }) => postLookup({ q }, signal) });

/** A record as this person saved it, for as long as the lists don't have it. */
export type Saved = {
  entity: RecordEntity;
  /** Every ordinary field, all from the same version. */
  record: Record<string, unknown> & { id: string; version: number; archived: 0 | 1 };
  /** Of a kind of data. They are not part of the record. */
  counts?: CountEntry[];
  /** When the list that the record belongs to now had last loaded. Once it has loaded again, it is what counts. */
  loadedAt: number;
};
/** Nothing loads this: lib/saved.ts writes it, and useRecords puts it over the lists. */
export const savedQuery = queryOptions<Saved[]>({ queryKey: ['saved'], queryFn: skipToken, gcTime: Infinity });

/** Everything that is loaded stays in this object, in memory, and nowhere else. */
export function createQueryClient(onNoAccess: () => void): QueryClient {
  const client = new QueryClient({
    queryCache: new QueryCache({ onError: (error) => { if (error.kind === 'no-access') onNoAccess(); } }),
    defaultOptions: {
      queries: {
        // Otherwise a request waits without an error while the browser is offline, which looks like loading.
        networkMode: 'always',
        retry: (failures, error) => failures < 1 && (error.kind === 'offline' || error.kind === 'failed'),
        retryDelay: 500,
      },
    },
  });
  // Writing to a query doesn't pass its options.
  client.setQueryDefaults(savedQuery.queryKey, { gcTime: Infinity });
  return client;
}

/** Loads again, in the background, everything that can have changed with a record: all but who is signed in, and what `isLoading` already. */
export function refresh(client: QueryClient, isLoading: (query: Query) => boolean = () => false): void {
  const isOther = (query: Query) => query.queryKey[0] !== meQuery.queryKey[0] && !isLoading(query);
  // An answer to a request from before the change would count as newer than the change. On its own,
  // Query lets a request go on if it is the first one, or if no page needs its answer any more.
  void client.cancelQueries({ predicate: (query) => isOther(query) && query.state.fetchStatus === 'fetching' });
  void client.invalidateQueries({ predicate: isOther });
}
/** Then the page says that the sign-in ended, or that this person may not use the app any more. */
export const checkSignIn = (client: QueryClient): void => { void client.invalidateQueries({ queryKey: meQuery.queryKey }); };
