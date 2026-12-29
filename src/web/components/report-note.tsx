import type { ReactNode } from 'react';

/** How a report that differs from the record stands out. */
export const DIFFERS = 'mt-1 border-l-4 border-notice pl-2 text-sm font-medium whitespace-pre-line wrap-anywhere';

/** Beside or under a recorded value: what a source reports instead. Only to read. The record's own page has a button to use it. */
export const ReportNote = ({ children }: { children: ReactNode }) => <p className={DIFFERS}>{children}</p>;
