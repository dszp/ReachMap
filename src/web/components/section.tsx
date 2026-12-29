import { type ReactNode, useId } from 'react';

/** A part of a page that has a heading. */
export function Section({ title, children, jumpId }: { title: ReactNode; children?: ReactNode; /** For a button that goes to the heading. */ jumpId?: string }) {
  const ownId = useId();
  const id = jumpId ?? ownId;
  return (
    <section aria-labelledby={id} className="mt-8">
      <h2 id={id} tabIndex={jumpId ? -1 : undefined} className="mb-3 scroll-mt-20 text-lg font-semibold wrap-anywhere">{title}</h2>
      {children}
    </section>
  );
}
