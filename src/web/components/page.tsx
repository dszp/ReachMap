import { NAME } from '../../shared/name.ts';
import { type ReactNode, useEffect } from 'react';

/** A page with its heading. `kind` goes in the title of the tab, which history keeps, so it never names a record. */
export function Page({ kind, title, children }: { kind: string; title: string; children?: ReactNode }) {
  useEffect(() => { document.title = `${kind} · ${NAME}`; }, [kind]);
  return (
    <>
      <h1 className="text-2xl font-bold wrap-anywhere">{title}</h1>
      {children}
    </>
  );
}
