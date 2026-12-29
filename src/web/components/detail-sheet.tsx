import { type ReactNode, useRef } from 'react';
import { useWide } from '../lib/use-wide.ts';
import { Sheet, SheetContent, SheetTitle } from './ui/sheet.tsx';

/** Details over a page: a side panel on a wide screen, a bottom sheet on a phone. */
export function DetailSheet({ title, children, onDismiss }: { title: string; children: ReactNode; onDismiss: () => void }) {
  const opener = useRef<Element | null>(null);
  return (
    <Sheet open onOpenChange={(open) => { if (!open) onDismiss(); }}>
      <SheetContent
        side={useWide() ? 'right' : 'bottom'}
        aria-describedby={undefined}
        onOpenAutoFocus={() => { opener.current = document.activeElement; }}
        onCloseAutoFocus={(event) => {
          // Radix knows only a trigger of its own. If the page was opened with the sheet, nothing had the focus before.
          event.preventDefault();
          const target = opener.current?.isConnected && opener.current !== document.body ? opener.current : document.querySelector('main');
          (target as HTMLElement | null)?.focus({ preventScroll: true });
        }}
      >
        <SheetTitle className="pr-12 text-xl font-semibold wrap-anywhere">{title}</SheetTitle>
        {children}
      </SheetContent>
    </Sheet>
  );
}
