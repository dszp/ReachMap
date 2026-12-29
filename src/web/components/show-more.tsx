import { formatNumber } from '../../shared/format.ts';
import { Button } from './ui/button.tsx';

/** How many records a list starts with, and adds at a time. More than the real map has, and few enough to be quick on a phone. */
export const STEP = 200;

export function ShowMore({ shown, total, onShowMore }: { shown: number; total: number; onShowMore: () => void }) {
  if (shown >= total) return null;
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <p>{`Showing ${formatNumber(shown)} of ${formatNumber(total)}`}</p>
      <Button variant="outline" className="print:hidden" onClick={onShowMore}>{`Show ${formatNumber(Math.min(STEP, total - shown))} more`}</Button>
    </div>
  );
}
