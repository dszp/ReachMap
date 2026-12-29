import type { ReactNode } from 'react';

export const FieldList = ({ children }: { children: ReactNode }) => <dl className="grid gap-x-6 gap-y-4 md:grid-cols-2">{children}</dl>;

/** A label with what belongs to it. `isWide` takes every column of the list. */
export const Entry = ({ label, isWide, children }: { label: string; isWide?: boolean; children: ReactNode }) => (
  <div className={isWide ? 'min-w-0 md:col-span-2' : 'min-w-0'}>
    <dt className="text-sm text-muted-foreground">{label}</dt>
    <dd className="min-w-0 wrap-anywhere">{children}</dd>
  </div>
);
