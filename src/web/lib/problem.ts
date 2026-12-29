import { type QueryClient, notifyManager, useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useSyncExternalStore } from 'react';
import { meQuery } from './queries.ts';

/** What is wrong with the data on screen. `since` is when the oldest part of it was loaded, if anything was. */
export type Problem = { kind: 'signed-out'; since: number | undefined } | { kind: 'offline' | 'failed'; since: number };

/** The worst problem of the data that the page uses now. Where nothing was loaded at all, the page says so in that place. */
function currentProblem(client: QueryClient): Problem | undefined {
  const active = client.getQueryCache().getAll().filter((query) => query.isActive());
  const failed = active.filter((query) => query.state.status === 'error');
  if (failed.some((query) => query.state.error?.kind === 'signed-out')) {
    // No more data comes, so all of it is old, also what has not failed yet. Who is signed in is not on screen.
    const times = active.filter((query) => query.state.data !== undefined && query.queryKey[0] !== meQuery.queryKey[0]).map((query) => query.state.dataUpdatedAt);
    return { kind: 'signed-out', since: times.length ? Math.min(...times) : undefined };
  }
  const old = failed.filter((query) => query.state.data !== undefined);
  if (!old.length) return undefined;
  return {
    kind: old.some((query) => query.state.error?.kind === 'offline') ? 'offline' : 'failed',
    since: Math.min(...old.map((query) => query.state.dataUpdatedAt)),
  };
}

export function useProblem(): { problem: Problem | undefined; onRetry: () => void } {
  const client = useQueryClient();
  const last = useRef<Problem | undefined>(undefined);
  const subscribe = useCallback((onChange: () => void) => client.getQueryCache().subscribe(notifyManager.batchCalls(onChange)), [client]);
  const problem = useSyncExternalStore(subscribe, () => {
    const next = currentProblem(client);
    // The same object while nothing has changed, as useSyncExternalStore needs.
    if (JSON.stringify(next) !== JSON.stringify(last.current)) last.current = next;
    return last.current;
  });
  return { problem, onRetry: () => void client.refetchQueries({ type: 'active', predicate: (query) => query.state.status === 'error' }) };
}
