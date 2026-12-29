import { useQuery } from '@tanstack/react-query';
import type { ObservationEntry, RecordEntity } from '../../shared/api.ts';
import { recordQuery } from '../lib/queries.ts';
import { LoadFailed } from './states.tsx';

/** What only the record's own address gives: what sources reported, and how many credentials there are. */
export function useReports<E extends RecordEntity>(entity: E, id: string) {
  const { data, error, refetch } = useQuery(recordQuery(entity, id));
  const observations: ObservationEntry[] = data?.observations ?? [];
  return { data, observations, isMissing: error !== null && !data, error, onRetry: () => void refetch() };
}

export type Report = ReturnType<typeof useReports>;

export const ReportsFailed = ({ report: { isMissing, error, onRetry } }: { report: Pick<Report, 'isMissing' | 'error' | 'onRetry'> }) =>
  isMissing && <LoadFailed what="What sources reported didn't load." error={error} onRetry={onRetry} />;
