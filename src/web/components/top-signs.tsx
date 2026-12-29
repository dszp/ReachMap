import { CircleQuestionMark, Pin, PinOff } from 'lucide-react';
import type { ReactNode } from 'react';
import type { AccessLevel } from '../../shared/format.ts';

// What Top vendors draws, for the page and its legend. shared/legend.ts has the name and the meaning of each.

const DOTS = { full: 'border-foreground bg-foreground', could: 'border-dashed border-foreground', none: 'border-input' } as const;
/** One point. The words beside a row of these say how many there are. */
export const Dot = ({ kind }: { kind: keyof typeof DOTS }) => (
  <span data-sign={`point/${kind}`} className={`inline-grid size-4 shrink-0 place-content-center rounded-full border-[1.5px] text-xs leading-none font-bold print:[print-color-adjust:exact] ${DOTS[kind]}`}>{kind === 'could' && '?'}</span>
);
export const Dots = ({ points, most }: { points: number; most: number }) => (
  <span aria-hidden className="inline-flex gap-1">{[1, 2, 3].map((i) => <Dot key={i} kind={i <= points ? 'full' : i <= most ? 'could' : 'none'} />)}</span>
);

export const OpenMark = () => <span data-sign="point/open" className="inline-flex shrink-0"><CircleQuestionMark aria-hidden className="size-4" strokeWidth={2.25} /></span>;
/** Text about something that nobody has confirmed. */
export const Open = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <span className={`inline-flex items-start gap-1 font-medium ${className}`}><span className="mt-0.5 inline-flex"><OpenMark /></span><span className="min-w-0">{children}</span></span>
);

/** The first two are an outline, so that selecting a row moves nothing. */
export const ROW_EDGES = {
  chosen: 'outline-3 -outline-offset-2 outline-foreground', related: 'outline-2 -outline-offset-1 outline-foreground',
  top: 'border-l-6 [border-left-style:double] border-l-foreground', out: 'border-l-6 [border-left-style:double] border-l-foreground',
} as const;
const TAG = 'inline-flex items-center gap-1.5 rounded-sm bg-foreground px-2 py-0.5 text-sm font-semibold text-background print:[print-color-adjust:exact]';
const PINS = { top: Pin, out: PinOff } as const;
export const CallTag = ({ call }: { call: 'top' | 'out' }) => {
  const Icon = PINS[call];
  return <span data-sign={`row/${call}`} className={TAG}><Icon aria-hidden className="size-3.5 shrink-0" strokeWidth={2.25} />{`Your call: ${call === 'top' ? 'always at the top' : 'kept out'}`}</span>;
};
/** For the legend, where the words stand beside it. */
export const PIN: Record<string, ReactNode> = Object.fromEntries(Object.entries(PINS).map(([call, Icon]) => [call, <span key={call} className={TAG}><Icon className="size-3.5" strokeWidth={2.25} /></span>]));

/** How far an arrow is from the edge of the list. */
const HEAD = 9;
const head = (y: number) => `M${HEAD + 1} ${y - 5.5}L1 ${y}L${HEAD + 1} ${y + 5.5}Z`;
/** A line from one row to another, on the right of the list. `atFrom` and `atTo`: data moves to that row. */
export function SideLine({ from, to, depth, chosen }: { from: number; to: number; depth: number; chosen?: { level: AccessLevel; atFrom: boolean; atTo: boolean } }) {
  const path = `M${chosen?.atFrom ? HEAD : 0} ${from}C${depth} ${from} ${depth} ${to} ${chosen?.atTo ? HEAD : 0} ${to}`;
  if (!chosen) return <g data-sign="side/line"><path d={path} fill="none" stroke="var(--input)" strokeWidth={1} /></g>;
  return (
    <g data-sign="side/chosen" data-level={chosen.level}>
      <path d={path} fill="none" stroke="var(--hue)" strokeWidth={2.5} />
      {chosen.atFrom && <path d={head(from)} fill="var(--hue)" />}
      {chosen.atTo && <path d={head(to)} fill="var(--hue)" />}
    </g>
  );
}

/** Between the vendor of a panel, on the left, and one that it is connected to. The words are beside it. */
export function FlowArrow({ isIn, isOut }: { /** Data moves to the vendor of the panel. */ isIn: boolean; isOut: boolean }) {
  return (
    <svg aria-hidden data-sign={`flow/${isIn && isOut ? 'both' : isIn || isOut ? 'one' : 'unknown'}`} viewBox="0 0 36 14" width="36" height="14" className="shrink-0">
      <path d={`M${isIn ? 8 : 1} 7H${isOut ? 28 : 35}`} stroke="currentColor" strokeWidth={2} />
      {isIn && <path d="M10 1.5L1 7L10 12.5Z" fill="currentColor" />}
      {isOut && <path d="M26 1.5L35 7L26 12.5Z" fill="currentColor" />}
    </svg>
  );
}
