import type { ReactNode } from 'react';
import { LEGEND, type SignKind, signsOf } from '../../shared/legend.ts';
import type { AccessLevel } from '../../shared/format.ts';
import type { GraphLine } from '../../shared/graph.ts';
import type { Category } from '../../shared/clients.ts';
import { MARK } from '../../shared/chart.ts';
import { AccessBadge, FactLine } from './access-badge.tsx';
import { EDGES, LineDrawing } from './ChartNode.tsx';
import { CategorySign, CountBar } from './clients-signs.tsx';
import { Dot, OpenMark, PIN, ROW_EDGES, SideLine } from './top-signs.tsx';
import { PossibleMark } from './PossibleMark.tsx';

// The legend of a chart. The words come from shared/legend.ts, and what draws the chart draws the samples too.

const LINE: GraphLine = { id: '', a: 'a', b: 'b', connectionIds: ['1'], disabled: 0, hidden: 0, hiddenInUse: 0, level: 'read', flow: 'forward', hasUnknownFlow: false, dataTypes: [] };
const OWN = [{ x: 2, y: 8 }, { x: 46, y: 8 }];
const LineSample = ({ line, isShared = false }: { line?: Partial<GraphLine>; isShared?: boolean }) => (
  <svg width="48" height="16" viewBox="0 0 48 16"><LineDrawing line={{ ...LINE, ...line }} route={isShared ? { shared: OWN, own: [] } : { shared: [], own: OWN }} /></svg>
);
const LINES: Record<string, ReactNode> = {
  one: <LineSample />, both: <LineSample line={{ flow: 'both' }} />, unknown: <LineSample line={{ flow: 'unknown' }} />,
  on: <LineSample />, off: <LineSample line={{ disabled: 1 }} />, neutral: <LineSample line={{ disabled: 1, hidden: 1, hiddenInUse: 1 }} />, shared: <LineSample isShared />,
};
const TEXTS: Record<string, string> = { doubted: MARK.trim(), hidden: '2 hidden', partly: 'Some directions…', archived: 'Archived' };

/** Only the drawing, and not its name again, which stands beside it. */
function Sample({ kind, name, sign }: { kind: SignKind; name: string; sign: string }) {
  if (kind === 'flow' || kind === 'line') return LINES[name];
  if (kind === 'edge') {
    const { box, name: text } = EDGES[name as keyof typeof EDGES];
    return <span data-sign={sign} className={`block w-16 rounded-lg bg-card px-2 py-1 text-xs ${box}`}><span className={text}>Name</span></span>;
  }
  if (kind === 'point') return name === 'open' ? <OpenMark /> : <Dot kind={name as 'full'} />;
  if (kind === 'row') return <span data-sign={sign} className={`flex h-7 w-14 items-center justify-center rounded-lg border border-border bg-card ${ROW_EDGES[name as keyof typeof ROW_EDGES]}`}>{PIN[name]}</span>;
  if (kind === 'side') return <svg width="48" height="28" viewBox="0 0 48 28"><SideLine from={5} to={23} depth={48} {...(name === 'chosen' && { chosen: { level: 'read', atFrom: false, atTo: true } })} /></svg>;
  if (kind === 'clients') return <span className="grid w-16 gap-1"><CategorySign category={name as Category} /><CountBar category={name as Category} share={1} /></span>;
  if (name === 'possible') return <PossibleMark text="Possible" />;
  return <span data-sign={sign} className={`text-xs ${name === 'archived' ? 'font-bold' : ''}`}>{TEXTS[name]}</span>;
}

/** A level and a fact have their name in the drawing. The other signs have it beside them. */
function SignName({ kind, name, sign, text }: { kind: SignKind; name: string; sign: string; text: string }) {
  if (kind === 'level') return <AccessBadge level={name as AccessLevel} />;
  if (kind === 'connected' || kind === 'holds' || kind === 'access') return <span className="font-medium"><FactLine kind={kind} fact={name} text={text} /></span>;
  return <span className="flex items-center gap-3"><span aria-hidden className="flex w-16 shrink-0 justify-start"><Sample kind={kind} name={name} sign={sign} /></span><span className="font-medium">{text}</span></span>;
}

/** Everything that a chart, or the page that gives other `parts`, can draw, with what it means. */
export const ChartLegend = ({ parts = LEGEND }: { parts?: typeof LEGEND }) => (
  <>
    {parts.map(({ title, about, kinds }) => (
      <section key={title} className="mt-6">
        <h3 className="font-semibold">{title}</h3>
        <p className="mt-1 text-sm text-muted-foreground">{about}</p>
        <dl className="mt-3 grid gap-3">
          {kinds.flatMap((kind) => signsOf(kind).map(({ sign, key, name, meaning }) => (
            <div key={sign}>
              <dt><SignName kind={kind} name={key} sign={sign} text={name} /></dt>
              <dd className="mt-0.5 text-sm">{meaning}</dd>
            </div>
          )))}
        </dl>
      </section>
    ))}
  </>
);
