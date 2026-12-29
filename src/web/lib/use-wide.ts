import { useSyncExternalStore } from 'react';

/** The width from which Tailwind's `md:` applies. */
const WIDE = '(min-width: 48rem)';

/** The widths from which a page has the 272 px that src/shared/layout.ts needs for each column, with its margins and a scroll bar. */
const COLUMNS = { two: '(min-width: 37.5rem)', three: '(min-width: 54.5rem)', four: '(min-width: 72rem)' };

function newMediaHook(media: string): () => boolean {
  const subscribe = (onChange: () => void) => {
    const query = window.matchMedia(media);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  };
  return () => useSyncExternalStore(subscribe, () => window.matchMedia(media).matches);
}

/** True if there is room for a table or a side panel. */
export const useWide = newMediaHook(WIDE);
const [useTwo, useThree, useFour] = [newMediaHook(COLUMNS.two), newMediaHook(COLUMNS.three), newMediaHook(COLUMNS.four)];
/** For how many columns of a chart there is room. */
export function useChartColumns(): number {
  const [two, three, four] = [useTwo(), useThree(), useFour()];
  return four ? 4 : three ? 3 : two ? 2 : 1;
}
