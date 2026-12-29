import { Link } from '@tanstack/react-router';
import type { End } from '../lib/records.ts';

export const ArchivedMark = () => <span className="ml-2 inline-block rounded-md border border-current px-1.5 text-sm font-medium">Archived</span>;

/** A vendor or system by name, or by ID if its record isn't loaded. An end that isn't recorded has no ID. */
export function EndLink({ end, className = 'link' }: { end: End; className?: string }) {
  if (!end.id) return end.name;
  return (
    <>
      <Link to={end.entity === 'vendor' ? '/vendors/$id' : '/systems/$id'} params={{ id: end.id }} search={{}} className={className}>{end.name ?? end.id}</Link>
      {end.archived && <ArchivedMark />}
    </>
  );
}
