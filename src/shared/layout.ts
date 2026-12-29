import { Graph as Dagre, layout } from '@dagrejs/dagre';
import type { Graph, GraphLine, GraphNode } from './graph.ts';

// Where each box, label and line of a chart goes, in pixels at normal size. The app and the printed
// chart both draw from this, so it is pure: the same graph always gives the same places.

export type Point = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number };
/**
 * The way of a line. `own` belongs to this line alone, runs from the side of `a` to the side of `b`, and
 * is where the arrows go. `shared` is the way from a box to there. Several lines can have it in common, so
 * it can't show the color of one. `label` is the box that the label is attached to, or null for one that
 * stands on its own line.
 */
export type Route = { shared: Point[]; own: Point[]; label: string | null };
export interface Placed extends Graph {
  width: number; height: number;
  /** The box of each node, and of the label of each line, by ID. */
  at: Record<string, Box>;
  /** By the ID of the line. */
  routes: Record<string, Route>;
}

/** The space inside a page 360 px wide. */
const TALL_WIDTH = 328;
const COLUMNS = 4;
/** What each column of a wide chart with a center takes. */
const COLUMN = 272;
const CENTER_WIDTH = 320;
/** A label with three lines of text. One more says what the switches hide. */
const LABEL = 60;
const LABEL_LINE = 16;
/** From where a line leaves the shared way to its label. Two arrows fit. */
const BRANCH = 28;
/** Between two shared ways that run side by side. */
const LANE = 8;
/** With more than this, lines share a lane. Their labels still tell them apart. */
const MAX_LANES = 10;
const GAP = 16;

const OVERVIEW_BOX = 224;
/** Of a label that stands on its own line. "99 disabled and 99 others hidden" fits, in the wider fonts too. */
const FREE_LABEL_WIDTH = 216;
/** Between a column of boxes and a column of labels in the overview. Lines move up or down only here, so that they never run behind a box. */
const GUTTER = 36;
/** How far a line runs straight before and after that. An arrow fits. */
const STRAIGHT = 12;
/** How far a line stays from the corners of a box, and from the end of a loop. */
const CORNER = 12;
/** How far a row of boxes without a line can reach: five of them, one a little wider, on a sheet of paper. */
const OVERVIEW_ROW = 1096;

/** Names can take two lines. More is cut off, and the details have all of it. */
export const linesOfName = (name: string, width: number): 1 | 2 => (name.length > ((width - 24) / 8) * 0.9 ? 2 : 1);
/** What the vendor is to us, and each of the three facts, has a line of its own. */
export const FACT_LINE = 16;
const FACTS = 3;
const heightOf = (node: GraphNode, width: number) => 32 + 20 * linesOfName(node.name, width) + (node.reach ? FACTS * FACT_LINE : 0);
const heightOfLabel = (line: GraphLine) => LABEL + (line.hidden ? LABEL_LINE : 0);
const isSelf = (line: GraphLine) => line.a === line.b;
const middleOf = ({ y, h }: Box) => y + h / 2;

/** `wide` has up to `columns` of 272 px with a center, and takes the width it needs without one. `tall` is one column for a phone. */
export function place(g: Graph, shape: 'wide' | 'tall', centerId?: string, columns = COLUMNS): Placed {
  const center = g.nodes.find((node) => node.id === centerId);
  if (shape === 'tall') return inOneColumn(g, center);
  return center && g.lines.every((line) => line.a === center.id) ? inColumns(g, center, columns) : inLayers(g);
}

/** The labels of a box connected to itself sit on top of it, and the line runs from the label to the box. */
function loop(label: Box, box: Box, id: string): Route {
  const x = label.x - 12;
  return { shared: [], own: [{ x: label.x, y: middleOf(label) }, { x, y: middleOf(label) }, { x, y: middleOf(box) }, { x: box.x, y: middleOf(box) }], label: id };
}

/**
 * All boxes under each other. A line belongs to the lower one of its boxes: its label sits on top of
 * that box, and the line comes down from the upper box on the left.
 */
function inOneColumn(g: Graph, center: GraphNode | undefined): Placed {
  const order = nearEachOther(g, center);
  const indexOf = new Map(order.map((node, i) => [node.id, i]));
  const upperOf = (line: GraphLine) => Math.min(indexOf.get(line.a)!, indexOf.get(line.b)!);
  const lowerOf = (line: GraphLine) => Math.max(indexOf.get(line.a)!, indexOf.get(line.b)!);

  // The lines that come from one box share a lane, down to the last box that they reach.
  const lanes = new Map<number, number>();
  const ends: number[] = [];
  for (const i of order.keys()) {
    const last = Math.max(...g.lines.filter((line) => upperOf(line) === i && !isSelf(line)).map(lowerOf));
    if (last < 0) continue;
    const free = ends.findIndex((end) => end <= i);
    const lane = free < 0 ? ends.length : free;
    ends[lane] = last;
    lanes.set(i, lane % MAX_LANES);
  }
  const x = BRANCH + 4 + LANE * (Math.max(1, Math.min(ends.length, MAX_LANES)) - 1);
  const w = TALL_WIDTH - x;
  const at: Placed['at'] = {};
  const routes: Placed['routes'] = {};
  let y = 0;
  for (const [i, node] of order.entries()) {
    const own = g.lines.filter((line) => lowerOf(line) === i).sort((a, b) => Number(isSelf(a)) - Number(isSelf(b)) || upperOf(a) - upperOf(b));
    for (const line of own) {
      at[line.id] = { x, y, w, h: heightOfLabel(line) };
      y += heightOfLabel(line);
    }
    const box = { x, y, w, h: heightOf(node, w) };
    at[node.id] = box;
    y += box.h + GAP;
    for (const line of own) {
      const label = at[line.id]!;
      if (isSelf(line)) {
        routes[line.id] = loop(label, box, node.id);
        continue;
      }
      const lane = 4 + LANE * lanes.get(upperOf(line))!;
      const start = middleOf(at[order[upperOf(line)]!.id]!);
      const branch = [{ x: lane, y: middleOf(label) }, { x, y: middleOf(label) }];
      routes[line.id] = { shared: [{ x, y: start }, { x: lane, y: start }, branch[0]!], own: indexOf.get(line.a)! < i ? branch : branch.reverse(), label: node.id };
    }
  }
  return { ...g, width: TALL_WIDTH, height: Math.max(0, y - GAP), at, routes };
}

/** The center first. Without one, boxes that are connected come one after another, and those with nothing last. */
export function nearEachOther(g: Graph, center: GraphNode | undefined): GraphNode[] {
  if (center) return [center, ...g.nodes.filter((node) => node !== center)];
  const neighbors = new Map(g.nodes.map((node) => [node.id, [] as string[]]));
  for (const line of g.lines) {
    if (isSelf(line)) continue;
    neighbors.get(line.a)!.push(line.b);
    neighbors.get(line.b)!.push(line.a);
  }
  const degree = (node: GraphNode) => neighbors.get(node.id)!.length;
  const byDegree = g.nodes.map((node, i) => ({ node, i })).sort((a, b) => degree(b.node) - degree(a.node) || a.i - b.i).map(({ node }) => node);
  const found = new Set<GraphNode>();
  for (const first of byDegree) {
    // A Set can grow while it is walked, so this reaches everything that is connected to the first one.
    const group = new Set([first]);
    if (!found.has(first)) for (const node of group) for (const next of byDegree) if (neighbors.get(node.id)!.includes(next.id)) group.add(next);
    for (const node of group) found.add(node);
  }
  return [...found];
}

/** The center on top, and the others under it in rows. Each column has one shared way down. */
function inColumns(g: Graph, center: GraphNode, columns: number): Placed {
  const at: Placed['at'] = {};
  const routes: Placed['routes'] = {};
  const x = BRANCH + 8;
  // All of them are on one line at most.
  const own = g.lines.filter(isSelf);
  for (const line of own) at[line.id] = { x, y: 0, w: CENTER_WIDTH, h: heightOfLabel(line) };
  const top = { x, y: Math.max(0, ...own.map(heightOfLabel)), w: CENTER_WIDTH, h: heightOf(center, CENTER_WIDTH) };
  at[center.id] = top;
  for (const line of own) routes[line.id] = loop(at[line.id]!, top, center.id);

  const bottom = top.y + top.h;
  const crossing = bottom + GAP;
  const others = g.lines.filter((line) => !isSelf(line));
  const nodeOf = new Map(g.nodes.map((node) => [node.id, node]));
  const w = COLUMN - x - 8;
  let y = crossing + GAP;
  for (let first = 0; first < others.length; first += columns) {
    const row = others.slice(first, first + columns);
    // The boxes of a row start at the same height, with their labels on top.
    const boxes = y + Math.max(...row.map(heightOfLabel));
    for (const [column, line] of row.entries()) {
      const left = column * COLUMN;
      const label = { x: left + x, y: boxes - heightOfLabel(line), w, h: heightOfLabel(line) };
      at[line.id] = label;
      at[line.b] = { x: left + x, y: boxes, w, h: heightOf(nodeOf.get(line.b)!, w) };
      const branch = { x: left + 8, y: middleOf(label) };
      routes[line.id] = {
        shared: [{ x: x + 24, y: bottom }, { x: x + 24, y: crossing }, { x: branch.x, y: crossing }, branch],
        own: [branch, { x: label.x, y: branch.y }],
        label: line.b,
      };
    }
    y = boxes + Math.max(...row.map((line) => at[line.b]!.h)) + GAP;
  }
  return { ...g, width: Math.max(x + CENTER_WIDTH, Math.min(columns, others.length) * COLUMN), height: others.length ? y - GAP : bottom, at, routes };
}

/** From left to right, along the way that the data moves. Boxes without a line come under the others. */
function inLayers(g: Graph): Placed {
  const at: Placed['at'] = {};
  const routes: Placed['routes'] = {};
  const isConnected = new Set(g.lines.filter((line) => !isSelf(line)).flatMap((line) => [line.a, line.b]));
  const loops = new Map(g.lines.filter(isSelf).map((line) => [line.a, line]));
  const heightOfLoop = (line: GraphLine | undefined) => (line ? heightOfLabel(line) : 0);
  /** The label of a loop is as wide as its box, and needs more room to say what is hidden. */
  const widthOf = (node: GraphNode) => (loops.get(node.id)?.hidden ? FREE_LABEL_WIDTH : OVERVIEW_BOX);
  const heightWithLoop = (node: GraphNode) => heightOf(node, widthOf(node)) + heightOfLoop(loops.get(node.id));
  /** Puts a box where there is room for `heightWithLoop`, with the label of its loop on top. */
  const put = (node: GraphNode, x: number, y: number) => {
    const line = loops.get(node.id);
    const box = { x, y: y + heightOfLoop(line), w: widthOf(node), h: heightOf(node, widthOf(node)) };
    at[node.id] = box;
    if (!line) return;
    at[line.id] = { x, y, w: widthOf(node), h: heightOfLabel(line) };
    routes[line.id] = loop(at[line.id]!, box, node.id);
  };

  let [width, height] = [0, 0];
  if (isConnected.size) {
    const dagre = new Dagre({ multigraph: true });
    dagre.setGraph({ rankdir: 'LR', nodesep: 24, edgesep: 16, ranksep: 2 * GUTTER, marginx: GAP, marginy: 4 });
    for (const node of g.nodes) if (isConnected.has(node.id)) dagre.setNode(node.id, { width: widthOf(node), height: heightWithLoop(node) });
    const isTurned = (line: GraphLine) => line.flow === 'reverse';
    for (const line of g.lines) if (!isSelf(line)) dagre.setEdge(isTurned(line) ? line.b : line.a, isTurned(line) ? line.a : line.b, { width: FREE_LABEL_WIDTH, height: heightOfLabel(line), labelpos: 'c' }, line.id);
    layout(dagre);
    for (const node of g.nodes) {
      if (!isConnected.has(node.id)) continue;
      const { x, y } = dagre.node(node.id) as Point;
      put(node, Math.round(x - widthOf(node) / 2), Math.round(y - heightWithLoop(node) / 2));
    }
    // Everything in a column has the same middle, and the library keeps the points of a line clear of what else is there.
    const halfOf = new Map<number, number>();
    const widen = (x: number, half: number) => halfOf.set(Math.round(x), Math.max(half, halfOf.get(Math.round(x)) ?? 0));
    for (const id of isConnected) widen((dagre.node(id) as Point).x, at[id]!.w / 2);
    const ways = g.lines.filter((line) => !isSelf(line)).map((line) => {
      const { x, y, points } = dagre.edge(isTurned(line) ? line.b : line.a, isTurned(line) ? line.a : line.b, line.id) as Point & { points: Point[] };
      at[line.id] = { x: Math.round(x - FREE_LABEL_WIDTH / 2), y: Math.round(y - heightOfLabel(line) / 2), w: FREE_LABEL_WIDTH, h: heightOfLabel(line) };
      widen(x, FREE_LABEL_WIDTH / 2);
      // From left to right. The first and the last point are on the edges of the boxes, and get a better place below.
      const isFromA = at[line.a]!.x < at[line.b]!.x;
      return { line, isFromA, left: isFromA ? line.a : line.b, right: isFromA ? line.b : line.a, between: points.slice(1, -1).sort((p, q) => p.x - q.x) };
    });
    /** Where the lines on one side of a box touch it, by line: spread over its height, in the order of where they go. */
    const ends = (side: 'left' | 'right') => new Map([...Map.groupBy(ways, (way) => way[side])].flatMap(([id, own]) => {
      const box = at[id]!;
      const top = box.y + CORNER + (side === 'right' && loops.has(id) ? box.h / 2 : 0);
      const next = (way: (typeof own)[number]) => way.between.at(side === 'right' ? -1 : 0)!.y;
      return own.toSorted((p, q) => next(p) - next(q)).map((way, i) => [way.line.id, Math.round(top + ((box.y + box.h - CORNER - top) * (i + 1)) / (own.length + 1))] as const);
    }));
    const [starts, stops] = [ends('left'), ends('right')];
    /** Straight through a whole column, from one gap to the next. The way up or down is in the middle of the gap. */
    const through = (x: number, y: number): Point[] => {
      const half = halfOf.get(Math.round(x)) ?? 0;
      return [{ x: Math.round(x - half) - STRAIGHT, y: Math.round(y) }, { x: Math.round(x + half) + STRAIGHT, y: Math.round(y) }];
    };
    for (const { line, isFromA, left, right, between } of ways) {
      const [start, stop] = [starts.get(line.id)!, stops.get(line.id)!];
      const own = [
        { x: at[left]!.x + at[left]!.w, y: start }, through((dagre.node(left) as Point).x, start)[1]!,
        ...between.flatMap(({ x, y }) => through(x, y)),
        through((dagre.node(right) as Point).x, stop)[0]!, { x: at[right]!.x, y: stop },
      ];
      routes[line.id] = { shared: [], own: isFromA ? own : own.reverse(), label: null };
    }
    const size = dagre.graph() as { width: number; height: number };
    [width, height] = [Math.ceil(size.width), Math.ceil(size.height)];
  }

  const alone = g.nodes.filter((node) => !isConnected.has(node.id));
  const rows: GraphNode[][] = [];
  let right = Infinity;
  for (const node of alone) {
    if (right + GAP + widthOf(node) > OVERVIEW_ROW) {
      rows.push([]);
      right = 0;
    }
    rows.at(-1)!.push(node);
    right += GAP + widthOf(node);
  }
  let y = height ? height + 2 * GAP : 0;
  for (const row of rows) {
    let x = GAP;
    for (const node of row) {
      put(node, x, y);
      x += widthOf(node) + GAP;
    }
    width = Math.max(width, x - GAP);
    y += Math.max(...row.map(heightWithLoop)) + GAP;
  }
  return { ...g, width, height: alone.length ? y - GAP : height, at, routes };
}
