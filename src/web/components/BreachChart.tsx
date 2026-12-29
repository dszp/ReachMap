import { Link } from '@tanstack/react-router';
import { MARK, factsOf, underName, weightOf } from '../../shared/chart.ts';
import type { ChartLink, ChartRow } from '../../shared/breach.ts';
import { STATUS_LABELS, describe } from '../../shared/format.ts';
import type { GraphNode } from '../../shared/graph.ts';
import type { End } from '../lib/records.ts';
import { AccessBadge, FactLine } from './access-badge.tsx';
import { EDGES, LineDrawing, colorOf } from './ChartNode.tsx';
import { EndLink } from './end-link.tsx';

// The flowchart of one vendor or system: it is on top, and each thing that it connects to has a row under it, on a wide
// screen too. The browser lays it out, not React Flow, so long names wrap, nothing moves sideways and it prints. It draws
// boxes, icons, lines and arrows with what the other charts use, so the legend holds for it.

/** From the way that all lines share to a label. */
const REACH = 28;
/** How far down a label its arrow is, in the middle of its first line. */
const ARROW_AT = 18;

type Texts = {
  /** What stands for the box, with its page. */
  endOf: (node: GraphNode) => End;
  /** Which way the data moves, by the name of the end that isn't the box. */
  routeOf: (link: ChartLink, node: GraphNode) => string;
  /** Who can act, if it isn't the one that this chart is about. */
  actsOf: (link: ChartLink) => string | undefined;
  isDoubted: (id: string) => boolean;
};

/** The way down that all lines share. It starts at the first arrow if nothing is above it, and stops at the last one. */
const Way = ({ isLast = false, isTop = false }: { isLast?: boolean; isTop?: boolean }) => (
  <span aria-hidden data-sign="line/shared" className="absolute left-0 border-l-[1.5px] border-input" style={{ top: isTop ? ARROW_AT : 0, ...(isLast ? { height: ARROW_AT } : { bottom: 0 }) }} />
);

/** One connection. All of it is the link to its details. */
function Label({ link, node, texts, isFirst, isLast = false, isTop = false }: { link: ChartLink; node: GraphNode; texts: Texts; isFirst: boolean; isLast?: boolean; isTop?: boolean }) {
  const { line, id } = link;
  const acts = texts.actsOf(link);
  const status = line.disabled ? STATUS_LABELS.disabled : undefined;
  return (
    <div className="relative pl-7">
      <Way isLast={isLast} isTop={isTop} />
      <svg aria-hidden width={REACH} height="16" viewBox={`0 0 ${REACH} 16`} className="absolute left-0" style={{ top: ARROW_AT - 8 }}>
        <LineDrawing line={line} route={{ shared: [], own: [{ x: 0, y: 8 }, { x: REACH, y: 8 }] }} />
      </svg>
      <Link
        to="." search={(before) => ({ ...before, connection: id })} state={{ openedHere: true }} data-level={colorOf(line)}
        className={`block min-h-11 border border-b-0 border-l-4 border-input border-l-(--hue) bg-background px-2.5 py-1.5 text-xs hover:bg-muted ${isFirst ? 'rounded-t-lg' : ''}`}
      >
        <span className="flex flex-wrap items-center gap-x-1.5 text-[0.8125rem]">{texts.isDoubted(id) && <span data-sign="mark/doubted">{MARK}</span>}<AccessBadge level={line.level} />{status && <strong>{`· ${status}`}</strong>}</span>
        <span className="block text-link underline wrap-anywhere">{texts.routeOf(link, node)}</span>
        {line.dataTypes.length > 0 && <span className="block wrap-anywhere">{`Data: ${describe('dataTypes', line.dataTypes)}`}</span>}
        {acts && <span className="block font-medium wrap-anywhere">{acts}</span>}
      </Link>
    </div>
  );
}

function Box({ node, end, edge, isJoined, systems = [] }: { node: GraphNode; end: End; edge: keyof typeof EDGES; isJoined: boolean; systems?: End[] }) {
  return (
    <div data-sign={`edge/${edge}`} className={`bg-card px-2.5 py-1.5 ${isJoined ? 'rounded-b-lg' : 'rounded-lg'} ${EDGES[edge].box}`}>
      <p className={`wrap-anywhere ${EDGES[edge].name}`}>{end.id ? <EndLink end={{ ...end, archived: false }} /> : end.name}</p>
      <p className="text-xs">{end.archived && <><strong data-sign="mark/archived">Archived</strong>{' · '}</>}{underName(node)}</p>
      <div className="text-xs">{factsOf(node).map(({ kind, key, text }) => <FactLine key={kind} kind={kind} fact={key} text={text} />)}</div>
      {systems.length > 0 && (
        <div className="mt-2 border-t border-border pt-2 text-sm">
          <p aria-hidden className="font-medium">Its own systems</p>
          <ul className="text-base" aria-label={`Systems of ${node.name}`}>{systems.map((system) => <li key={system.id}><EndLink end={system} /></li>)}</ul>
        </div>
      )}
    </div>
  );
}

/** `systems` are those of the vendor in the center. A connection between them stands on top of it. */
export function BreachChart({ center, rows, systems, texts }: { center: ChartRow; rows: ChartRow[]; systems: End[]; texts: Texts }) {
  return (
    <ol className="breach-chart max-w-2xl" aria-label={`Flowchart of ${center.node.name}`}>
      <li>
        {center.links.map((link, i) => <Label key={link.id} link={link} node={center.node} texts={texts} isFirst={i === 0} isTop={i === 0} />)}
        <Box node={center.node} end={texts.endOf(center.node)} edge="center" isJoined={false} systems={systems} />
      </li>
      {rows.map(({ node, links }, i) => {
        const isEnd = i === rows.length - 1;
        return (
          <li key={node.id} className="ml-3">
            <div className="relative h-4"><Way /></div>
            {links.map((link, k) => <Label key={link.id} link={link} node={node} texts={texts} isFirst={k === 0} isLast={isEnd && k === links.length - 1} />)}
            <div className="relative pl-7">
              {!isEnd && <Way />}
              <Box node={node} end={texts.endOf(node)} edge={weightOf(node)} isJoined />
            </div>
          </li>
        );
      })}
    </ol>
  );
}
