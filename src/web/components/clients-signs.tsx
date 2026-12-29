import { Boxes, CircleQuestionMark, CircleX, Database, Eye, type LucideIcon, Pencil } from 'lucide-react';
import type { Category } from '../../shared/clients.ts';

// What Clients’ data draws, for the page and its legend. shared/legend.ts has the name and the meaning of each.

const ICONS: Record<Category, readonly LucideIcon[]> = { 'copy-change': [Database, Pencil], copy: [Database], change: [Pencil], read: [Eye], open: [CircleQuestionMark], other: [Boxes], none: [CircleX] };
export const CategorySign = ({ category }: { category: Category }) => (
  <span aria-hidden data-sign={`clients/${category}`} className="inline-flex w-9 shrink-0 gap-1">{ICONS[category].map((Icon, i) => <Icon key={i} className="size-4" strokeWidth={2.25} />)}</span>
);

const BARS: Record<'sure' | 'open' | 'no', string> = {
  sure: 'bg-foreground',
  open: 'bg-[repeating-linear-gradient(90deg,var(--foreground)_0_3px,transparent_3px_6px)]',
  no: 'border border-foreground',
};
/** `share` is its part of the longest bar. The number beside it says how many. */
export const CountBar = ({ category, share }: { category: Category; share: number }) => (
  <span aria-hidden data-bar={category} className={`block h-1.5 rounded-xs print:[print-color-adjust:exact] ${BARS[category === 'open' ? 'open' : category === 'other' || category === 'none' ? 'no' : 'sure']}`} style={{ width: `max(${share * 100}%, 6px)` }} />
);
