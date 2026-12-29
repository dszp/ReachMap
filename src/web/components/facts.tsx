import type { ReactNode } from 'react';

/** The few things a short card says under its name, on as few lines as they need. Leaves out what is empty. */
export const Facts = ({ facts }: { facts: ReactNode[] }) => (
  <div data-slot="facts" className="flex flex-wrap items-center gap-x-4 gap-y-1 pb-1 text-sm">
    {facts.map((fact, i) => fact && <div key={i} className="min-w-0 wrap-anywhere">{fact}</div>)}
  </div>
);
