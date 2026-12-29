import { type ReactNode, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { STEP, ShowMore } from './show-more.tsx';

/** One item under the other, the first ones at once and the rest on request. Paper has no button for the rest, so it gets all of them. */
export function InSteps<T>({ items, children }: { items: readonly T[]; children: (item: T) => ReactNode }) {
  const [limit, setLimit] = useState(STEP);
  useEffect(() => {
    const showAll = () => flushSync(() => setLimit(Infinity));
    window.addEventListener('beforeprint', showAll);
    return () => window.removeEventListener('beforeprint', showAll);
  }, []);
  return (
    <>
      <div className="grid gap-3">{items.slice(0, limit).map(children)}</div>
      <ShowMore shown={Math.min(limit, items.length)} total={items.length} onShowMore={() => setLimit(limit + STEP)} />
    </>
  );
}
