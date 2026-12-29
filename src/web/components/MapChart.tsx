import { ReactFlow, type ReactFlowInstance, type Viewport } from '@xyflow/react';
import { Maximize, Shapes, ZoomIn, ZoomOut } from 'lucide-react';
import { type FocusEvent, type SyntheticEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { GraphLine, GraphNode } from '../../shared/graph.ts';
import type { Box, Placed } from '../../shared/layout.ts';
import { type BoxNode, ChartBox, ChartLabel, ChartLine, type LabelNode, type LineEdge } from './ChartNode.tsx';
import { Unseen } from './forms.tsx';
import { Button } from './ui/button.tsx';

const NODE_TYPES = { box: ChartBox, label: ChartLabel };
const EDGE_TYPES = { line: ChartLine };
/** The text can still be read at this size. A chart that would have to be smaller starts here, and moves sideways. */
const READABLE = 0.9;
const MAX_ZOOM = 2;
const STEP = 1.25;

const limited = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);
// The buttons describe themselves, so what React Flow says about its own keyboard control would be wrong.
const NO_DESCRIPTIONS = { 'node.a11yDescription.default': '', 'node.a11yDescription.keyboardDisabled': '', 'edge.a11yDescription.default': '' };
const PLAIN = { 'aria-describedby': undefined, 'aria-roledescription': undefined };
/** Where the handles of a ChartBox are, until React Flow has measured them. */
const HANDLES = (['source', 'target'] as const).map((type) => ({ type, position: 'left' as NonNullable<BoxNode['handles']>[number]['position'], x: 0, y: 0 }));
const placeOf = ({ x, y, w, h }: Box) => ({ position: { x, y }, width: w, height: h, measured: { width: w, height: h }, style: { pointerEvents: 'none' as const }, domAttributes: PLAIN });

/** React Flow would take every touch, and every press on a button. It gets two fingers, and the mouse beside the buttons. */
function keepFromPanning(event: SyntheticEvent) {
  const { nativeEvent, target } = event;
  if ('touches' in nativeEvent ? (nativeEvent as TouchEvent).touches.length < 2 : (target as Element).closest('button')) event.stopPropagation();
}

type Props = {
  /** Everything has its place already: src/shared/layout.ts gives it. */
  placed: Placed; centerId?: string | undefined;
  /** What the chart shows, for a screen reader. */
  name: string;
  isArchived: (node: GraphNode) => boolean;
  /** The IDs of the connections that a source reports something else about. */
  doubted: ReadonlySet<string>;
  /** Gets the ID of a box or a line. */
  onSelect: (id: string) => void;
  onLegend: () => void;
};

/** A chart to look at and to select from. The page scrolls it, so it is as high as it needs to be. */
export function MapChart(props: Props) {
  const frame = useRef<HTMLDivElement>(null);
  const [space, setSpace] = useState<number>();
  useLayoutEffect(() => {
    const measure = () => setSpace(frame.current!.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame.current!);
    return () => observer.disconnect();
  }, []);
  // Without a layout, as in a test, there is no width. The chart then has its normal size.
  return <div ref={frame} className="print:hidden">{space !== undefined && <Flow {...props} space={space || props.placed.width} />}</div>;
}

function Flow({ placed, centerId, name, isArchived, doubted, onSelect, onLegend, space }: Props & { space: number }) {
  const fit = Math.min(1, space / placed.width);
  const start = Math.max(fit, READABLE);
  const [view, setView] = useState<Viewport>({ x: 0, y: 0, zoom: start });
  const flow = useRef<ReactFlowInstance<BoxNode | LabelNode, LineEdge>>(null);
  const frame = useRef<HTMLDivElement>(null);

  /** The chart is always as high as its content, so only the page moves up and down. */
  const show = (zoom: number, x: number) => {
    const next = { x: limited(x, Math.min(0, space - placed.width * zoom), 0), y: 0, zoom };
    // First the height, or the browser could not scroll as far as it has to.
    flushSync(() => setView(next));
    void flow.current?.setViewport(next);
  };
  /** Keeps what is in the middle there. */
  const zoomTo = (zoom: number) => {
    const next = limited(zoom, fit, MAX_ZOOM);
    show(next, space / 2 - ((space / 2 - view.x) * next) / view.zoom);
  };
  const isFirst = useRef(true);
  useLayoutEffect(() => {
    if (isFirst.current) isFirst.current = false;
    else {
      const next = { x: 0, y: 0, zoom: start };
      setView(next);
      void flow.current?.setViewport(next);
    }
  }, [start, space, placed.width]);

  /** After two fingers moved it, the page takes over how far down that was. */
  const onMoveEnd = (event: unknown, { x, y, zoom }: Viewport) => {
    if (!event) return;
    show(zoom, x);
    if (y) window.scrollBy(0, -y);
  };
  /**
   * Brings what gets the focus into view, sideways. The browser does the rest. Only for the keyboard: under a mouse, the
   * chart would move away between press and release, and the click would be lost.
   */
  const onFocus = ({ target }: FocusEvent) => {
    const box = placed.at[(target as HTMLElement).dataset.chart ?? ''];
    if (!box || !target.matches(':focus-visible')) return;
    const [left, right] = [box.x * view.zoom + view.x, (box.x + box.w) * view.zoom + view.x];
    if (left < 0 || right > space) show(view.zoom, view.x - (left < 0 ? left - 8 : right - space + 8));
  };

  const { nodes, edges } = useMemo(() => {
    const names = new Map(placed.nodes.map((node) => [node.id, node.name]));
    const boxOf = (node: GraphNode): BoxNode => ({ id: node.id, type: 'box', ...placeOf(placed.at[node.id]!), handles: HANDLES, data: { node, isArchived: isArchived(node), isCenter: node.id === centerId, onSelect } });
    const labelOf = (line: GraphLine): LabelNode => ({
      id: line.id, type: 'label', ...placeOf(placed.at[line.id]!),
      data: { line, names: { a: names.get(line.a)!, b: names.get(line.b)! }, at: placed.routes[line.id]!.label, isDoubted: line.connectionIds.some((id) => doubted.has(id)), onSelect },
    });
    // The Tab key goes from top to bottom: the labels on a box, the box, and the lines that start there.
    const yOf = (id: string) => placed.at[id]!.y;
    const inOrder = placed.nodes.toSorted((p, q) => yOf(p.id) - yOf(q.id) || placed.at[p.id]!.x - placed.at[q.id]!.x);
    const labels = (isIt: (line: GraphLine, label: string | null) => boolean) => placed.lines.filter((line) => isIt(line, placed.routes[line.id]!.label)).sort((p, q) => yOf(p.id) - yOf(q.id)).map(labelOf);
    return {
      nodes: inOrder.flatMap((node) => [...labels((_, label) => label === node.id), boxOf(node), ...labels((line, label) => label === null && line.a === node.id)]),
      edges: placed.lines.map((line): LineEdge => ({
        id: line.id, type: 'line', source: line.a, target: line.b, interactionWidth: 24, ariaRole: 'presentation', domAttributes: { ...PLAIN, 'aria-hidden': true },
        data: { line, route: placed.routes[line.id]! },
      })),
    };
  }, [placed, centerId, isArchived, doubted, onSelect]);

  const isWider = placed.width * view.zoom > space + 1;
  const isMoved = view.zoom !== start || view.x !== 0;
  return (
    <>
      <div className="chart-tools mb-1 flex flex-wrap items-center gap-2 py-2">
        <Button variant="outline" className="gap-2" aria-haspopup="dialog" onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); onLegend(); }}><Shapes aria-hidden className="size-5" />Legend</Button>
        <Button variant="outline" size="icon" disabled={view.zoom >= MAX_ZOOM} className="disabled:opacity-60" onClick={() => zoomTo(view.zoom * STEP)}><ZoomIn aria-hidden className="size-5" /><Unseen>Zoom in</Unseen></Button>
        <Button variant="outline" size="icon" disabled={view.zoom <= fit} className="disabled:opacity-60" onClick={() => zoomTo(view.zoom / STEP)}><ZoomOut aria-hidden className="size-5" /><Unseen>Zoom out</Unseen></Button>
        <Button variant="outline" size="icon" disabled={!isMoved} className="disabled:opacity-60" onClick={() => show(start, 0)}><Maximize aria-hidden className="size-5" /><Unseen>Reset the zoom</Unseen></Button>
        {isWider && <p className="text-sm text-muted-foreground"><span className="pointer-coarse:hidden">Drag the chart to move it sideways.</span><span className="hidden pointer-coarse:inline">Use two fingers to move the chart.</span></p>}
      </div>
      {/* The last 44 px are for React Flow's credit link. */}
      <div
        ref={frame} className="chart" data-wider={isWider || undefined} style={{ height: placed.height * view.zoom + 44 }}
        onTouchStartCapture={keepFromPanning} onMouseDownCapture={keepFromPanning} onFocus={onFocus}
      >
        <ReactFlow
          // React Flow's own role would make a screen reader pass every key on to the page.
          ref={(element) => { element?.setAttribute('role', 'group'); }}
          aria-label={name} nodes={nodes} edges={edges} nodeTypes={NODE_TYPES} edgeTypes={EDGE_TYPES}
          onInit={(instance) => { flow.current = instance; }} defaultViewport={view} minZoom={fit} maxZoom={MAX_ZOOM}
          translateExtent={[[0, 0], [Math.max(placed.width, space / fit), placed.height + 44 / fit]]}
          nodesDraggable={false} nodesConnectable={false} nodesFocusable={false} edgesFocusable={false} elementsSelectable={false} disableKeyboardA11y
          deleteKeyCode={null} selectionKeyCode={null} multiSelectionKeyCode={null} panActivationKeyCode={null} zoomActivationKeyCode={null}
          panOnDrag zoomOnPinch zoomOnScroll={false} panOnScroll={false} zoomOnDoubleClick={false} preventScrolling={false}
          ariaLabelConfig={NO_DESCRIPTIONS} onMoveEnd={onMoveEnd}
          onEdgeClick={(_, { id }) => {
            // The details give the focus back to what had it, and a line can't have it.
            frame.current!.querySelector<HTMLElement>(`[data-chart="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
            onSelect(id);
          }}
        />
      </div>
    </>
  );
}
