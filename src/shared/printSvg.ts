import { MARK, arrow, countOnLine, factsOf, hiddenCount, nameOfLine, nameOfNode, pathOf, shortRouteOf, underName, weightOf } from './chart.ts';
import { ACCESS_LABELS } from './format.ts';
import { type Graph, type GraphLine, type GraphNode, isLineNeutral, isLineOff } from './graph.ts';
import { EDGE_SIGNS, FLOW_SIGNS, LINE_SIGNS } from './legend.ts';
import { type Box, FACT_LINE, type Placed, linesOfName, nearEachOther, place } from './layout.ts';
import { fitted, inPixels, linesOf, widthOfText } from './lines.ts';
import { xmlText } from './xml.ts';

// A chart on sheets of paper, as SVG that needs nothing else: no script, no font and no address. It has
// to be clear in black and white, so words and the kind of line say what color says on screen.

export type SheetInfo = {
  title: string;
  /** When it was made, in the reader's time, with the zone. */
  at: string;
  by: string;
  leftOut: string[];
  /** What holds for all of the data. */
  notice?: string | null | undefined;
  /** The date of the data itself. */
  collected?: string | undefined;
  sheet?: { number: number; of: number } | undefined;
  /** The box in the middle. The legend explains its thick edge. */
  centerId?: string | undefined;
  isArchived?: (node: GraphNode) => boolean;
  /** The connections that a source reports something else about, by ID. */
  disagrees?: ReadonlySet<string>;
};

/** US Letter on its side inside margins of 0.4 inches, in pixels of 1/96 inch. A little is left, because rounding must not push it to a second page. */
export const SHEET = { w: 979, h: 735 };
/** The smallest text of a chart is 12 px. At this scale it is 8 points on paper. */
const SMALLEST = 8 / 9;
/** The text around the chart: 8.25 points. */
const SMALL = 11;
const LINE = 14;
const TOP = 52;
const FONT = 'Arial, Helvetica, sans-serif';
const BLACK = '#000000';
const GRAY = '#8c8c8c';

/** Text of a file that XML can hold. Everything that a person or a source wrote goes through this. */
const escaped = (text: string): string => xmlText(text).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
const textAt = (x: number, y: number, size: number, text: string, more = '') => `<text x="${x}" y="${y}" font-size="${size}"${more}>${escaped(text)}</text>`;
const BOLD = ' font-weight="bold"';

type Sample = [text: string, draw: string];
const line = (color: string, width: number, dash = '') => `<path d="M0 -4H30" fill="none" stroke="${color}" stroke-width="${width}"${dash}/>`;
const DASH = ' stroke-dasharray="6 4"';
const samplesOf = (hasCenter: boolean): Sample[] => [
  ...(hasCenter ? (['center', 'strong', 'quiet'] as const).map((edge): Sample => [EDGE_SIGNS[edge].paper!, edgeOf(edge, { x: 1, y: -10, w: 28, h: 12 }, 3)]) : []),
  ...(['one', 'both', 'unknown'] as const).map((flow): Sample => [FLOW_SIGNS[flow].paper, `${line(BLACK, 2.5)}${(flow === 'unknown' ? [] : flow === 'one' ? [ACROSS] : [ACROSS, ACROSS.toReversed()]).map(([from, to]) => `<path d="${arrow(from!, to!)}" fill="${BLACK}"/>`).join('')}`]),
  [LINE_SIGNS.off.paper!, line(BLACK, 2.5, DASH)],
  [LINE_SIGNS.neutral.paper!, line(GRAY, 2.5)],
  ...(hasCenter ? [[LINE_SIGNS.shared.paper!, line(BLACK, 1)] satisfies Sample] : []),
];
const ACROSS = [{ x: 0, y: -4 }, { x: 30, y: -4 }];
/** The edge of a box, on the chart and in the legend. */
const edgeOf = (edge: keyof typeof EDGE_SIGNS, { x, y, w, h }: Box, round: number, fill = 'none') =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${round}" fill="${fill}" stroke="${edge === 'quiet' ? GRAY : BLACK}" stroke-width="${edge === 'center' ? 2.5 : 1}"/>${
    edge === 'strong' ? `<rect x="${x + 2.5}" y="${y + 2.5}" width="${w - 5}" height="${h - 5}" rx="${round / 2}" fill="none" stroke="${BLACK}" stroke-width="1"/>` : ''}`;
const LABELS = 'Each label says the highest access level, how many connections there are, and which way data moves. Disabled connections count for the level and the direction only if all are disabled. Each box says what it is connected to, whether it holds data, and what it can access. “Not confirmed” never means no.';
const SPLIT = 'This chart is on several sheets. Each line is on one of them, and a box can be on more than one.';
const DISAGREES = `${MARK}A source disagrees with what this chart shows. The table of the chart has what it reported.`;
const small = inPixels(SMALL);
const wrapped = (text: string) => linesOf(text, SHEET.w, small).map(({ start, end }) => text.slice(start, end));

/** What the text under a chart depends on. */
type Foot = Pick<SheetInfo, 'centerId' | 'leftOut' | 'disagrees' | 'notice'>;
/** The legend and what is left out, from the top of that part down. */
function footOf({ centerId, leftOut, disagrees, notice }: Foot, isSplit: boolean): { h: number; svg: string } {
  let [x, y] = [0, 18];
  const parts: string[] = [];
  for (const [text, draw] of samplesOf(centerId !== undefined)) {
    const w = 36 + widthOfText(text, small);
    if (x && x + w > SHEET.w) [x, y] = [0, y + LINE + 2];
    parts.push(`<g transform="translate(${Math.round(x)} ${y})">${draw}${textAt(36, 0, SMALL, text)}</g>`);
    x += w + 22;
  }
  y += 2;
  for (const text of [...(notice ? wrapped(notice) : []), ...wrapped(LABELS), ...(disagrees?.size ? wrapped(DISAGREES) : []), ...(isSplit ? wrapped(SPLIT) : []), ...wrapped(`Left out: ${leftOut.join('; ')}.`)]) parts.push(textAt(0, y += LINE, SMALL, text));
  return { h: y + 4, svg: `<path d="M0 2H${SHEET.w}" stroke="${BLACK}" stroke-width="0.75"/>${parts.join('')}` };
}

function boxOf(node: GraphNode, { x, y, w, h }: Box, isCenter: boolean, isArchived: boolean): string {
  const names = fitted(node.name, w - 20, inPixels(16, true), linesOfName(node.name, w));
  const edge = isCenter ? 'center' : weightOf(node);
  const kind = isArchived ? `Archived · ${underName(node)}` : underName(node);
  const under = y + 20 * names.length + 20;
  return `<g><title>${escaped(nameOfNode(node, isArchived))}</title>${edgeOf(edge, { x, y, w, h }, 8, '#ffffff')}${
    names.map((name, i) => textAt(x + 10, y + 22 + 20 * i, 16, name, edge === 'quiet' ? '' : BOLD)).join('')}${textAt(x + 10, under, 12, fitted(kind, w - 20, inPixels(12, isArchived), 1)[0]!, isArchived ? BOLD : '')}${
    factsOf(node).map(({ text }, i) => textAt(x + 10, under + FACT_LINE * (i + 1), 12, fitted(text, w - 20, inPixels(12), 1)[0]!)).join('')}</g>`;
}

function labelOf(l: GraphLine, { x, y, w, h }: Box, names: { a: string; b: string }, at: string | null, isMarked: boolean): string {
  const hidden = hiddenCount(l);
  const texts: [text: string, isBold: boolean][] = [[`${isMarked ? MARK : ''}${ACCESS_LABELS[l.level]}`, true], [countOnLine(l), false], ...(hidden ? [[hidden, false] satisfies [string, boolean]] : []), [shortRouteOf(l, names, at), false]];
  const color = isLineNeutral(l) ? GRAY : BLACK;
  return `<g><title>${escaped(nameOfLine(l, names, isMarked))}</title><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#ffffff" stroke="${BLACK}" stroke-width="0.75"/><path d="M${x + 2} ${y}V${y + h}" stroke="${color}" stroke-width="4"/>${
    texts.map(([text, isBold], i) => textAt(x + 12, y + 17 + 16 * i, isBold ? 13 : 12, fitted(text, w - 18, inPixels(isBold ? 13 : 12, isBold), 1)[0]!, isBold ? BOLD : '')).join('')}</g>`;
}

function lineOf(l: GraphLine, { shared, own }: Placed['routes'][string]): string {
  const color = isLineNeutral(l) ? GRAY : BLACK;
  const arrows = [(l.flow === 'forward' || l.flow === 'both') && arrow(own.at(-2)!, own.at(-1)!), (l.flow === 'reverse' || l.flow === 'both') && arrow(own[1]!, own[0]!)].filter(Boolean);
  return `${shared.length ? `<path d="${pathOf(shared)}" fill="none" stroke="${BLACK}" stroke-width="1"/>` : ''}<path d="${pathOf(own)}" fill="none" stroke="${color}" stroke-width="2.5"${isLineOff(l) ? DASH : ''}/>${
    arrows.map((d) => `<path d="${d}" fill="${color}"/>`).join('')}`;
}

/** Room for the chart on a sheet, in the pixels of the layout, at the smallest scale. */
const roomOf = (o: Foot, isSplit: boolean) => ({ w: SHEET.w / SMALLEST, h: (SHEET.h - TOP - footOf(o, isSplit).h - 8) / SMALLEST });

/** One sheet. A chart that sheetsOf didn't split makes the sheet larger: nothing is cut, and no text gets too small. */
export function printSvg(p: Placed, o: SheetInfo): string {
  const isSplit = o.sheet !== undefined && o.sheet.of > 1;
  const foot = footOf(o, isSplit);
  const room = SHEET.h - TOP - foot.h - 8;
  const scale = Math.max(SMALLEST, Math.min(1, SHEET.w / (p.width || 1), room / (p.height || 1)));
  const [w, h] = [Math.ceil(Math.max(SHEET.w, p.width * scale)), Math.ceil(Math.max(SHEET.h, p.height * scale + SHEET.h - room))];
  const nodeOf = new Map(p.nodes.map((node) => [node.id, node]));
  const sheet = `Sheet ${o.sheet?.number ?? 1} of ${o.sheet?.of ?? 1}`;
  const right = widthOfText(sheet, inPixels(14, true));
  const made = `Made ${o.at} by ${o.by}${o.collected ? ` · ${o.collected}` : ''}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="${FONT}" fill="${BLACK}"><title>${escaped(`${o.title}, ${sheet.toLowerCase()}`)}</title><rect width="${w}" height="${h}" fill="#ffffff"/>${
    textAt(0, 20, 20, fitted(o.title, w - right - 20, inPixels(20, true), 1)[0]!, BOLD)}${textAt(w - Math.ceil(right), 20, 14, sheet, BOLD)}${textAt(0, 38, 12, fitted(made, w, inPixels(12), 1)[0]!)}<g transform="translate(0 ${TOP}) scale(${scale})">${
    p.nodes.length ? '' : textAt(0, 20, 14, 'There is nothing to draw.')}${
    p.lines.map((l) => lineOf(l, p.routes[l.id]!)).join('')}${
    p.nodes.map((node) => boxOf(node, p.at[node.id]!, node.id === o.centerId, o.isArchived?.(node) ?? false)).join('')}${
    p.lines.map((l) => labelOf(l, p.at[l.id]!, { a: nodeOf.get(l.a)!.name, b: nodeOf.get(l.b)!.name }, p.routes[l.id]!.label, l.connectionIds.some((id) => o.disagrees?.has(id)))).join('')}</g><g transform="translate(0 ${h - foot.h})">${foot.svg}</g></svg>`;
}

/** Each try lays out a chart, so this keeps a large overview fast. */
const MAX_MISSES = 12;

/**
 * The chart on as many sheets as it needs. Each line is on one sheet, with the boxes at both of its
 * ends, so a box can be on several. The center is on all of them.
 */
export function sheetsOf(graph: Graph, o: Foot): Placed[] {
  const isFitting = (p: Placed, isSplit = true) => {
    const { w, h } = roomOf(o, isSplit);
    return p.width <= w && p.height <= h;
  };
  const center = graph.nodes.find((node) => node.id === o.centerId);
  const whole = place(graph, 'wide', o.centerId);
  if (isFitting(whole, false)) return [whole];

  // Lines with a box in common come one after another, so that they end up on the same sheet.
  const rank = new Map(nearEachOther(graph, center).map((node, i) => [node.id, i]));
  const ranksOf = (l: GraphLine) => [rank.get(l.a)!, rank.get(l.b)!].sort((a, b) => a - b) as [number, number];
  const lines = center ? graph.lines : graph.lines.toSorted((x, y) => ranksOf(x)[0] - ranksOf(y)[0] || ranksOf(x)[1] - ranksOf(y)[1]);
  const connected = new Set([...lines.flatMap(({ a, b }) => [a, b]), o.centerId]);
  let rest: (GraphLine | GraphNode)[] = [...lines, ...graph.nodes.filter((node) => !connected.has(node.id))];
  const placed = (items: typeof rest) => {
    const own = items.filter((item) => 'a' in item);
    const ids = new Set([o.centerId, ...own.flatMap(({ a, b }) => [a, b]), ...items.map(({ id }) => id)]);
    return place({ ...graph, nodes: graph.nodes.filter((node) => ids.has(node.id)), lines: own }, 'wide', o.centerId);
  };
  const sheets: Placed[] = [];
  while (rest.length) {
    // Halves the distance between what fits and what doesn't: each try lays out a chart, which takes time for a large one.
    let [fits, tooMany, best, n] = [1, rest.length + 1, placed(rest.slice(0, 1)), Math.min(rest.length, 16)];
    while (tooMany - fits > 1 && n > 1) {
      const next = placed(rest.slice(0, n));
      if (isFitting(next)) [fits, best] = [n, next];
      else tooMany = n;
      n = (fits + tooMany) >> 1;
    }
    const on = rest.slice(0, fits);
    const left = rest.slice(fits);
    // Around a center, all lines take the same room. In an overview, a later one can fit where the next one didn't.
    for (let i = 0, misses = 0; !center && i < left.length && misses < MAX_MISSES;) {
      const next = placed([...on, left[i]!]);
      if (isFitting(next)) {
        on.push(...left.splice(i, 1));
        [best, misses] = [next, 0];
      } else [i, misses] = [i + 1, misses + 1];
    }
    sheets.push(best);
    rest = left;
  }
  return sheets;
}
