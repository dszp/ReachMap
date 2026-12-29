import { type Edge, type EdgeProps, Handle, type Node, type NodeProps, Position } from '@xyflow/react';
import type { ReactNode } from 'react';
import { MARK, arrow, countOnLine, factsOf, flowSign, hiddenCount, isPartlyUnknown, lineSign, nameOfLine, nameOfNode, pathOf, shortRouteOf, underName, weightOf } from '../../shared/chart.ts';
import { type GraphLine, type GraphNode, isLineNeutral } from '../../shared/graph.ts';
import { type Route, linesOfName } from '../../shared/layout.ts';
import { AccessBadge, FactLine } from './access-badge.tsx';

// What a chart draws. Boxes and the labels of lines are real buttons, so the keyboard and a screen
// reader need nothing from React Flow. The lines themselves can only be clicked: their labels say it all.
// Everything with a meaning has a data-sign, which names its entry in shared/legend.ts. The legend draws its samples with
// what is exported here.

type Select = { onSelect: (id: string) => void };
export type BoxNode = Node<{ node: GraphNode; isArchived: boolean; isCenter: boolean } & Select, 'box'>;
/** `at` is the box that the label is attached to. Without one, the label stands on its line. `isDoubted` is true if a source disagrees about one of its connections. */
export type LabelNode = Node<{ line: GraphLine; names: { a: string; b: string }; at: string | null; isDoubted: boolean } & Select, 'label'>;
export type LineEdge = Edge<{ line: GraphLine; route: Route }, 'line'>;

/** React Flow lets the mouse through its boxes, so that it can drag the chart. `name` has all that is visible, in
 * an order that makes sense when it is read aloud. Safari doesn't focus a button that is clicked, and the details give the focus back to what opened them. */
const ChartButton = ({ id, name, className, level, sign, onSelect, children }: { id: string; name: string; className: string; level?: string; sign?: string; children: ReactNode } & Select) => (
  <button
    type="button" data-chart={id} data-level={level} data-sign={sign} aria-haspopup="dialog"
    style={{ pointerEvents: 'auto' }} className={`block size-full overflow-hidden px-2.5 text-left hover:bg-muted ${className}`}
    onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); onSelect(id); }}
  >
    <span className="sr-only">{name}</span>
    <span aria-hidden className="block">{children}</span>
  </button>
);

/** How the edge and the name of a box look. The words in the box say the same. */
export const EDGES = {
  center: { box: 'border-2 border-foreground', name: 'font-semibold' }, strong: { box: 'border-4 border-double border-foreground', name: 'font-semibold' },
  normal: { box: 'border border-input', name: 'font-semibold' }, quiet: { box: 'border border-input', name: 'text-muted-foreground' },
};

export function ChartBox({ data: { node, isArchived, isCenter, onSelect }, width = 0 }: NodeProps<BoxNode>) {
  const edge = isCenter ? 'center' : weightOf(node);
  return (
    <>
      <ChartButton
        id={node.id} name={nameOfNode(node, isArchived)} onSelect={onSelect} sign={`edge/${edge}`}
        className={`rounded-lg bg-card ${EDGES[edge].box}`}
      >
        <span className={`leading-5 wrap-anywhere ${EDGES[edge].name} ${linesOfName(node.name, width) === 2 ? 'line-clamp-2' : 'line-clamp-1'}`}>{node.name}</span>
        <span className="block overflow-hidden text-xs whitespace-nowrap">{isArchived && <><strong data-sign="mark/archived">Archived</strong>{' · '}</>}{underName(node)}</span>
        <span className="block text-xs">{factsOf(node).map(({ kind, key, text }) => <FactLine key={kind} kind={kind} fact={key} text={text} />)}</span>
      </ChartButton>
      {/* React Flow draws a line only between two of these. ChartLine takes its route from the layout. */}
      <Handle type="source" position={Position.Left} isConnectable={false} className="invisible" />
      <Handle type="target" position={Position.Left} isConnectable={false} className="invisible" />
    </>
  );
}

/** The level whose color a line and the edge of its label have, or 'neutral' for gray. styles.css has the colors. */
export const colorOf = (line: GraphLine) => (isLineNeutral(line) ? 'neutral' : line.level);

/** What someone needs most has a line of its own, with room for all of it. Only the names at the end can be cut off. */
export function ChartLabel({ data: { line, names, at, isDoubted, onSelect } }: NodeProps<LabelNode>) {
  return (
    <ChartButton
      id={line.id} name={nameOfLine(line, names, isDoubted)} level={colorOf(line)} onSelect={onSelect}
      className={`border border-l-4 border-l-(--hue) bg-background text-xs ${at ? 'rounded-t-lg border-b-0' : 'rounded-lg'}`}
    >
      <span className="block overflow-hidden text-[0.8125rem] whitespace-nowrap">{isDoubted && <span data-sign="mark/doubted">{MARK}</span>}<AccessBadge level={line.level} /></span>
      <span className="block overflow-hidden whitespace-nowrap">{countOnLine(line)}</span>
      {line.hidden > 0 && <span data-sign="mark/hidden" className="block overflow-hidden whitespace-nowrap">{hiddenCount(line)}</span>}
      <span data-sign={isPartlyUnknown(line) ? 'mark/partly' : undefined} className="line-clamp-1 break-all">{shortRouteOf(line, names, at)}</span>
    </ChartButton>
  );
}

export function ChartLine({ data, interactionWidth = 24 }: EdgeProps<LineEdge>) {
  return (
    <>
      <LineDrawing {...data!} />
      <path d={pathOf(data!.route.own)} fill="none" stroke="transparent" strokeWidth={interactionWidth} />
    </>
  );
}
/** What is seen of a line. */
export function LineDrawing({ line, route: { shared, own } }: { line: GraphLine; route: Pick<Route, 'shared' | 'own'> }) {
  return (
    <g data-level={colorOf(line)}>
      {shared.length > 0 && <path data-sign="line/shared" d={pathOf(shared)} fill="none" stroke="var(--input)" strokeWidth={1.5} pointerEvents="none" />}
      {own.length > 0 && (
        <g data-sign={`flow/${flowSign(line)}`}>
          <path data-sign={`line/${lineSign(line)}`} d={pathOf(own)} fill="none" stroke="var(--hue)" strokeWidth={2.5} strokeDasharray={lineSign(line) === 'off' ? '5 4' : undefined} />
          {(line.flow === 'forward' || line.flow === 'both') && <path d={arrow(own.at(-2)!, own.at(-1)!)} fill="var(--hue)" />}
          {(line.flow === 'reverse' || line.flow === 'both') && <path d={arrow(own[1]!, own[0]!)} fill="var(--hue)" />}
        </g>
      )}
    </g>
  );
}
